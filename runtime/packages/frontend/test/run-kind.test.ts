import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '@forge/shared';
import type { RunRecord } from '@forge/shared';
import { createApp, FileTranscriptSource } from '../src/index.ts';
import { textOf } from './html.ts';

const sampleRun = (id: string, ticketNumber: number | null = null): RunRecord => ({
  id,
  worker: 'builder',
  harness: 'pi',
  model: 'z-ai/glm-5',
  reasoningEffort: 'high',
  startTime: '2026-09-21T10:00:00.000Z',
  endTime: '2026-09-21T10:03:20.000Z',
  status: 'success',
  costStatus: 'billed',
  costUsd: 0.1234,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 4200,
  outputTokens: 850,
  cacheReadTokens: 800,
  cacheWriteTokens: 200,
  transcriptRef: null,
  sessionId: null,
  error: null,
  ticket: ticketNumber === null ? null : { repository: 'forge', number: ticketNumber, url: `https://github.com/rameezk/forge/issues/${ticketNumber}` },
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: 7200,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: { toolCalls: 12, failedToolResults: 2, retries: 1, compactions: 0 },
});

const PULL_REQUEST = 'https://github.com/rameezk/forge/pull/489';
const AT = '2026-09-21T10:00:00.000Z';

const dashboard = () => {
  const store = Store.open(':memory:');
  store.runs.insertRun(sampleRun('dispatch', 7));
  const dispatch = store.workloads.startDispatch({ repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/issues/7' }, 'dispatch', AT, 10, null);
  assert.ok('started' in dispatch);
  store.runs.insertRun(sampleRun('revision'));
  const revision = store.workloads.startRevision({ repository: 'forge', number: 489, url: PULL_REQUEST }, [], 'revision', AT, 10);
  assert.ok('started' in revision);
  store.workloads.endRevision(revision.started, 'done', '2026-09-21T10:03:20.000Z');
  store.runs.insertRun(sampleRun('resolution'));
  store.workloads.startConflictResolution({ repository: 'forge', number: 5, url: 'https://github.com/rameezk/forge/pull/5' }, [], 'resolution', new Date().toISOString(), 10, { headSha: 'head', defaultSha: 'default' });
  store.runs.insertRun(sampleRun('diagnosis', 7));
  store.diagnoses.startDiagnosis('dispatch', 'diagnosis', AT);
  store.runs.insertRun(sampleRun('manual'));
  return createApp({ store, transcripts: new FileTranscriptSource(mkdtempSync(join(tmpdir(), 'forge-transcripts-'))), css: '', logo: '', idiomorph: '', client: '' });
};

const summaryOf = async (id: string): Promise<string> =>
  (await (await dashboard().request(`/runs/${id}`)).text()).match(/<p[^>]*\sdata-summary[\s>][\s\S]*?<\/p>/)?.[0] ?? 'missing';

const kindOf = (summary: string): string | undefined => summary.match(/<span[^>]*\sdata-workload-kind[^>]*>([\s\S]*?)<\/span>/)?.[1];

const EXPECTED: [string, string][] = [
  ['dispatch', 'dispatch'],
  ['revision', 'revision'],
  ['resolution', 'conflict resolution'],
  ['diagnosis', 'diagnosis'],
];

test('given a dispatch, a revision, a conflict resolution and a diagnosis run, when each run page is requested, then its summary labels the kind', async () => {
  for (const [id, kind] of EXPECTED) {
    assert.equal(kindOf(await summaryOf(id)), kind, id);
  }
});

test('given a revision run of PR #489, when its page is requested, then the summary shows the pull request linked with the revision label under it and no revision pill', async () => {
  const summary = await summaryOf('revision');

  assert.match(summary, new RegExp(`<a[^>]*href="${PULL_REQUEST}"[^>]*>PR #489</a>`));
  assert.match(textOf(summary), /^done forge PR #489 revision/);
  assert.doesNotMatch(summary, /data-revision-pill|data-revises|revises/);
});

test('given a dispatch run of ticket #7, when its page is requested, then the All attempts link stays beside the ticket above the dispatch label', async () => {
  const summary = await summaryOf('dispatch');

  assert.match(textOf(summary), /^\w+ forge #7 All attempts dispatch/);
});

test('given a run with no workload, when its page is requested, then the summary shows manual and no kind label', async () => {
  const summary = await summaryOf('manual');

  assert.equal(kindOf(summary), undefined);
  assert.match(textOf(summary), /manual/);
});
