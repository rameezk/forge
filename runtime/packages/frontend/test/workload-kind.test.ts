import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { RunRecord } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { cardFor, rowFor, textOf } from './html.ts';

const sampleRun = (id: string, ticketNumber: number | null = null): RunRecord =>
  runRecord({
    id,
    ticket: ticketNumber === null ? null : { repository: 'forge', number: ticketNumber, url: `https://github.com/rameezk/forge/issues/${ticketNumber}` },
  });

const dashboard = () => {
  const store = Store.open(':memory:');
  store.runs.insertRun(sampleRun('dispatched', 7));
  const dispatch = store.workloads.startDispatch({ repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/issues/7' }, 'dispatched', '2026-09-21T10:00:00.000Z', 10, null);
  assert.ok('started' in dispatch);
  store.runs.insertRun(sampleRun('revised'));
  const revision = store.workloads.startRevision({ repository: 'forge', number: 489, url: 'https://github.com/rameezk/forge/pull/489' }, [], 'revised', '2026-09-21T10:00:00.000Z', 10);
  assert.ok('started' in revision);
  store.workloads.endRevision(revision.started, 'done', '2026-09-21T10:03:20.000Z');
  store.runs.insertRun(sampleRun('resolved'));
  store.workloads.startConflictResolution({ repository: 'forge', number: 5, url: 'https://github.com/rameezk/forge/pull/5' }, [], 'resolved', new Date().toISOString(), 10, { headSha: 'head', defaultSha: 'default' });
  store.runs.insertRun(sampleRun('manual'));
  return appOver(store);
};

const body = async (): Promise<string> => (await dashboard().request('/workloads?range=any')).text();
const kindOf = (html: string): string | undefined => html.match(/<span[^>]*\sdata-workload-kind[^>]*>[\s\S]*?<\/span>/)?.[0];

const EXPECTED: [string, string, string][] = [
  ['dispatched', 'dispatch', 'forge #7'],
  ['revised', 'revision', 'forge PR #489'],
  ['resolved', 'conflict resolution', 'forge PR #5'],
];

test('given a dispatch, a revision and a conflict resolution, when /workloads is requested, then each row and card labels its kind under its ticket or pull request', async () => {
  const page = await body();

  for (const [id, kind, subject] of EXPECTED) {
    for (const html of [rowFor(page, id), cardFor(page, id)]) {
      const cell = html.match(/\sdata-run-ticket[^>]*>([\s\S]*?)(?=<\/td>|<span class="font-semibold">)/)?.[1] ?? 'missing';
      assert.equal(textOf(cell), `${subject} ${kind}`, id);
      assert.equal(textOf(kindOf(cell) ?? ''), kind, id);
    }
  }
});

test('given a run with no workload, when /workloads is requested, then its row and card carry no kind label', async () => {
  const page = await body();

  assert.doesNotMatch(rowFor(page, 'manual'), /data-workload-kind/);
  assert.doesNotMatch(cardFor(page, 'manual'), /data-workload-kind/);
});

test('given a revision, when /workloads is requested, then the card has no revision pill beside its start time and the row has none either', async () => {
  const page = await body();

  assert.doesNotMatch(cardFor(page, 'revised'), /data-revision-pill/);
  assert.doesNotMatch(rowFor(page, 'revised'), /data-revision-pill/);
});
