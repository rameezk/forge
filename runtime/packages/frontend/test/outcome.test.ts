import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import { runOutcomeOf, runReasonOf } from '../src/outcome.ts';
import { runRecord } from './fixtures.ts';

const NOW = '2026-09-21T10:05:00.000Z';

test('given a run that reached its timeout, when its outcome and failure reason are asked for, then they are words alone', () => {
  const store = Store.open(':memory:');
  const run = runRecord({ id: 'timed-out', status: 'exceeded', exceededLimit: 'timeout', error: 'stopped at its timeout' });
  store.runs.insertRun(run);
  const issue = { repository: 'forge', number: 1, url: 'https://github.com/rameezk/forge/issues/1' };
  const start = store.workloads.startDispatch(issue, run.id, run.startTime, Number.MAX_SAFE_INTEGER, null);
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'failed', reason: 'exceeded', detail: 'timeout' }, NOW);

  const outcome = runOutcomeOf(undefined, store.workloads.dispatchOfRun(run.id, NOW) ?? undefined);

  assert.deepEqual(outcome, { state: 'failed', reason: { label: 'Exceeded', detail: 'timeout' } });
  assert.deepEqual(runReasonOf(run, outcome), { label: 'Exceeded', detail: 'timeout', stopped: true });
});
