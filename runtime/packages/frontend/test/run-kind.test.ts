import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { RunRecord } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';

const sampleRun = (id: string, ticketNumber: number | null = null): RunRecord =>
  runRecord({
    id,
    status: 'success',
    ticket: ticketNumber === null ? null : { repository: 'forge', number: ticketNumber, url: `https://github.com/rameezk/forge/issues/${ticketNumber}` },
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
  return appOver(store);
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
