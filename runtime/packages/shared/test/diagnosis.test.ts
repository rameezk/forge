import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DIAGNOSED_FAILURES,
  parseVerdict,
  Store,
  UNDIAGNOSED_FAILURES,
  type DispatchFailure,
  type RunRecord,
} from '../src/index.ts';

const PR = { repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/pull/7' };

const aRun = (id: string, overrides: Partial<RunRecord> = {}): RunRecord => ({
  id,
  worker: 'builder',
  harness: 'pi',
  model: 'm',
  reasoningEffort: null,
  startTime: new Date().toISOString(),
  endTime: new Date().toISOString(),
  status: 'success',
  costStatus: 'billed',
  costUsd: 1,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  transcriptRef: `${id}.jsonl`,
  sessionId: null,
  error: null,
  ticket: { repository: 'forge', number: 1, url: 'https://github.com/rameezk/forge/issues/1' },
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: null,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: null,
  ...overrides,
});

const failedDispatch = (store: Store, runId: string, reason: DispatchFailure, number = 1, at = new Date().toISOString()): void => {
  const start = store.workloads.startDispatch(
    { repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` },
    runId,
    at,
    Number.POSITIVE_INFINITY,
    null,
  );
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'failed', reason, detail: null }, at);
};

test('every failure reason sits in exactly one of the diagnosed and undiagnosed lists', () => {
  const overlap = DIAGNOSED_FAILURES.filter((reason) => (UNDIAGNOSED_FAILURES as readonly string[]).includes(reason));
  assert.deepEqual(overlap, []);
});

test('given failed workloads of each kind and reason, when the undiagnosed failures are listed, then only those in scope appear, each once its diagnosis starts', () => {
  const store = Store.open(':memory:');
  store.diagnoses.armDiagnosis('2000-01-01T00:00:00.000Z');
  failedDispatch(store, 'checks', 'check-failed', 1);
  failedDispatch(store, 'stopped', 'interrupted', 2);
  failedDispatch(store, 'noshell', 'devshell-failed', 3);
  const at = new Date().toISOString();
  const revision = store.workloads.startRevision(PR, [], 'revision', at, Number.POSITIVE_INFINITY);
  assert.ok('started' in revision);
  store.workloads.endRevision(revision.started, 'failed', at, { reason: 'unanswered', detail: null });
  const resolution = store.workloads.startConflictResolution(
    { ...PR, number: 8 },
    [],
    'resolution',
    at,
    Number.POSITIVE_INFINITY,
    { headSha: 'a', defaultSha: 'b' },
  );
  assert.ok('started' in resolution);
  store.workloads.endConflictResolution(resolution.started, 'failed', at, { reason: 'still-conflicting', detail: null });

  assert.deepEqual(
    store.diagnoses.undiagnosedFailures().map(({ runId }) => runId).toSorted(),
    ['checks', 'resolution', 'revision'],
  );

  store.diagnoses.startDiagnosis('checks', 'diagnosis-1', at);
  assert.deepEqual(
    store.diagnoses.undiagnosedFailures().map(({ runId }) => runId).toSorted(),
    ['resolution', 'revision'],
  );
});

test('given a failed diagnosis, when the undiagnosed failures are listed, then the failed run is not offered again and the diagnosis is not itself a failure to diagnose', () => {
  const store = Store.open(':memory:');
  store.diagnoses.armDiagnosis('2000-01-01T00:00:00.000Z');
  failedDispatch(store, 'checks', 'check-failed');
  const at = new Date().toISOString();
  const id = store.diagnoses.startDiagnosis('checks', 'diagnosis-1', at);
  store.diagnoses.endDiagnosis(id, 'failed', at, { detail: 'no diagnosis.json' });
  assert.deepEqual(store.diagnoses.undiagnosedFailures(), []);
  assert.equal(store.diagnoses.diagnosesOf('checks', at)[0]?.state, 'failed');
});

test('given a diagnosis that recorded a verdict, when the failed run is looked up, then it carries the verdict, newest first', () => {
  const store = Store.open(':memory:');
  failedDispatch(store, 'checks', 'check-failed');
  const first = store.diagnoses.startDiagnosis('checks', 'diagnosis-1', '2026-11-01T10:00:00.000Z');
  store.diagnoses.endDiagnosis(first, 'done', '2026-11-01T10:05:00.000Z', {
    verdict: { category: 'skill', evidence: [{ turn: 3, note: 'skipped the skill' }], suggestedFix: 'Fix the skill' },
  });
  const second = store.diagnoses.startDiagnosis('checks', 'diagnosis-2', '2026-11-02T10:00:00.000Z');
  store.diagnoses.endDiagnosis(second, 'failed', '2026-11-02T10:01:00.000Z', { detail: 'missing' });
  const diagnoses = store.diagnoses.diagnosesOf('checks', '2026-11-03T00:00:00.000Z');
  assert.deepEqual(diagnoses.map(({ runId }) => runId), ['diagnosis-2', 'diagnosis-1']);
  assert.equal(diagnoses[1]?.verdict?.category, 'skill');
  assert.equal(store.diagnoses.diagnosisOfRun('diagnosis-1', '2026-11-03T00:00:00.000Z')?.failedRunId, 'checks');
});

test('given a running diagnosis, when workloads are counted, then it holds no concurrency or review slot', () => {
  const store = Store.open(':memory:');
  failedDispatch(store, 'checks', 'check-failed');
  const at = new Date().toISOString();
  store.diagnoses.startDiagnosis('checks', 'diagnosis-1', at);
  assert.equal(store.workloads.liveWorkloads(at), 0);
  assert.equal(store.workloads.dispatchesInReview(at), 0);
});

test('given diagnosis runs in the store, when insights load with manual workloads included, then no diagnosis cohort or spend is counted', () => {
  const store = Store.open(':memory:');
  store.runs.insertRun(aRun('diagnosis-1', { costUsd: 9 }));
  const at = new Date().toISOString();
  failedDispatch(store, 'checks', 'check-failed');
  store.diagnoses.startDiagnosis('checks', 'diagnosis-1', at);
  const filter = { includeManual: true, kind: 'all' as const };
  assert.deepEqual(store.insights.listCohorts(filter), []);
  assert.deepEqual(store.insights.listPoints(filter), []);
  assert.deepEqual(store.insights.listProviderShares(filter), []);
  assert.deepEqual(store.insights.options(), { workers: [], repositories: [] });
});

test('given a verdict file, when it is parsed, then a valid one yields the verdict and each contract breach is refused', () => {
  const valid = { category: 'skill', evidence: [{ turn: 4, note: 'ignored the skill' }], suggestedFix: 'Reword it' };
  assert.deepEqual(parseVerdict(JSON.stringify(valid)), valid);
  for (const broken of [
    'not json',
    '[]',
    JSON.stringify({ ...valid, category: 'gremlins' }),
    JSON.stringify({ ...valid, evidence: [] }),
    JSON.stringify({ ...valid, evidence: [{ turn: 0, note: 'x' }] }),
    JSON.stringify({ ...valid, evidence: [{ turn: 1 }] }),
    JSON.stringify({ ...valid, suggestedFix: '' }),
  ]) {
    assert.throws(() => parseVerdict(broken), /diagnosis\.json/);
  }
});

test('given failures from before a diagnosis worker was first configured and one after, when the undiagnosed failures are listed, then only the later one is offered, and arming again moves nothing', () => {
  const store = Store.open(':memory:');
  failedDispatch(store, 'before', 'check-failed', 1, '2026-11-01T10:00:00.000Z');
  assert.deepEqual(store.diagnoses.undiagnosedFailures(), []);
  store.diagnoses.armDiagnosis('2026-11-02T00:00:00.000Z');
  failedDispatch(store, 'after', 'check-failed', 2, '2026-11-03T10:00:00.000Z');
  store.diagnoses.armDiagnosis('2026-11-01T00:00:00.000Z');
  assert.deepEqual(store.diagnoses.undiagnosedFailures().map(({ runId }) => runId), ['after']);
});

test('given a verdict with more evidence than the contract allows, when it is parsed, then it is refused', () => {
  const evidence = Array.from({ length: 21 }, (_, index) => ({ turn: index + 1, note: 'x' }));
  assert.throws(() => parseVerdict(JSON.stringify({ category: 'skill', evidence, suggestedFix: 'y' })), /at most 20/);
});

test('given a diagnosis of a run is running, when another is started by hand, then it is refused, and once the first ends or goes stale it is accepted', () => {
  const store = Store.open(':memory:');
  const at = '2026-11-01T10:00:00.000Z';
  const first = store.diagnoses.startDiagnosisUnlessRunning('checks', 'diagnosis-1', at);
  assert.equal(typeof first, 'number');
  assert.equal(store.diagnoses.startDiagnosisUnlessRunning('checks', 'diagnosis-2', at), null);
  assert.ok(store.diagnoses.startDiagnosisUnlessRunning('other', 'diagnosis-3', at) !== null);
  store.diagnoses.endDiagnosis(first as number, 'done', at, { detail: null });
  assert.ok(store.diagnoses.startDiagnosisUnlessRunning('checks', 'diagnosis-4', at) !== null);
  assert.equal(store.diagnoses.startDiagnosisUnlessRunning('checks', 'diagnosis-5', at), null);
  assert.ok(store.diagnoses.startDiagnosisUnlessRunning('checks', 'diagnosis-6', '2026-11-01T11:00:00.000Z') !== null);
});
