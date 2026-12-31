import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '@forge/shared';
import type { RevisionFailureRecord, RunRecord } from '@forge/shared';
import { createApp, FileTranscriptSource } from '../src/index.ts';
import { textOf } from './html.ts';

const sampleRun = (id: string): RunRecord => ({
  id,
  worker: 'reviser',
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
  ticket: null,
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: 7200,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: { toolCalls: 12, failedToolResults: 2, retries: 1, compactions: 0 },
});

const DETAIL = 'https://github.com/rameezk/forge/pull/9#issuecomment-1\nsecond line of the detail';

const dashboard = () => {
  const store = Store.open(':memory:');
  const revise = (runId: string, number: number, state: 'done' | 'failed', failure?: RevisionFailureRecord): void => {
    store.runs.insertRun(sampleRun(runId));
    const start = store.workloads.startRevision(
      { repository: 'forge', number, url: `https://github.com/rameezk/forge/pull/${number}` },
      [],
      runId,
      '2026-09-21T10:00:00.000Z',
      10,
    );
    assert.ok('started' in start);
    store.workloads.endRevision(start.started, state, '2026-09-21T10:03:20.000Z', failure);
  };
  revise('unanswered', 1, 'failed', { reason: 'unanswered', detail: DETAIL });
  revise('reasonless', 2, 'failed');
  revise('good', 3, 'done');
  store.runs.insertRun(sampleRun('resolving'));
  store.workloads.startConflictResolution({ repository: 'forge', number: 4, url: 'https://github.com/rameezk/forge/pull/4' }, [], 'resolving', new Date().toISOString(), 10, { headSha: 'head-a', defaultSha: 'default-a' });
  store.runs.insertRun(sampleRun('resolved'));
  const resolution = store.workloads.startConflictResolution({ repository: 'forge', number: 5, url: 'https://github.com/rameezk/forge/pull/5' }, [], 'resolved', '2026-09-21T10:00:00.000Z', 10, { headSha: 'head-b', defaultSha: 'default-b' });
  assert.ok('started' in resolution);
  store.workloads.endConflictResolution(resolution.started, 'failed', '2026-09-21T10:03:20.000Z', { reason: 'not-merged', detail: 'abc1234 is missing' });
  return createApp({ store, transcripts: new FileTranscriptSource(mkdtempSync(join(tmpdir(), 'forge-transcripts-'))), css: '', logo: '', idiomorph: '', client: '' });
};

const EXPECTED: [string, string][] = [
  ['unanswered', 'failed Unanswered: https://github.com/rameezk/forge/pull/9#issuecomment-1'],
  ['reasonless', 'failed no reason recorded'],
  ['good', 'done'],
];

test('given runs whose revisions ended with a reason, with no reason, and ok, when the list is requested, then each row leads with its revision outcome and no success pill', async () => {
  const body = await (await dashboard().request('/workloads?range=any')).text();

  for (const [id, expected] of EXPECTED) {
    const row = body.match(new RegExp(`<tr[^>]*\\sdata-run="${id}"[\\s\\S]*?</tr>`))?.[0] ?? '';
    const cell = row.match(/<td[^>]*>(?:(?!<\/td>)[\s\S])*data-(?:status|outcome)[\s\S]*?<\/td>/)?.[0] ?? 'missing';
    assert.equal(textOf(cell), expected, id);
    const card = body.match(new RegExp(`<article[^>]*\\sdata-run-card="${id}"[\\s\\S]*?</article>`))?.[0] ?? '';
    assert.ok(textOf(card).includes(expected), id);
  }
});

test('given the same runs, when each run page is requested, then the summary leads with the revision outcome, the reason sits in its own block, and the Revises link carries the outcome', async () => {
  const app = dashboard();

  for (const [id, expected] of EXPECTED) {
    const body = await (await app.request(`/runs/${id}`)).text();
    const summary = body.match(/<p[^>]*\sdata-summary[\s>][\s\S]*?<\/p>/)?.[0] ?? 'missing';
    assert.ok(textOf(summary).startsWith(expected.split(' ')[0]!), id);
    assert.doesNotMatch(summary, /data-status="success"/, id);
    assert.doesNotMatch(summary, /Unanswered|no reason recorded/, id);
    const revises = body.match(/<dd[^>]*\sdata-revised-pull-request[\s>][\s\S]*?<\/dd>/)?.[0] ?? 'missing';
    assert.match(revises, /\sdata-outcome="(done|failed)"/, id);
  }
});

test('given a conflict resolution that failed and one still running, when the list and run pages are requested, then each leads with its own outcome, failed or running', async () => {
  const app = dashboard();
  const list = await (await app.request('/workloads?range=any')).text();
  const row = (id: string): string => list.match(new RegExp(`<tr[^>]*\\sdata-run="${id}"[\\s\\S]*?</tr>`))?.[0] ?? '';

  assert.match(textOf(row('resolved')), /failed Not merged: abc1234 is missing/);
  assert.match(row('resolving'), /data-outcome="running"/);
  assert.doesNotMatch(row('resolving'), /data-status="success"/);
  const page = await (await app.request('/runs/resolved')).text();
  assert.match(textOf(page.match(/<p[^>]*\sdata-summary[\s>][\s\S]*?<\/p>/)?.[0] ?? ''), /^failed/);
  assert.match(textOf(page.match(/<details[^>]*\sdata-reason[\s>][\s\S]*?<\/details>/)?.[0] ?? ''), /Not merged\s*: abc1234 is missing/);
  const resolving = await (await app.request('/runs/resolving')).text();
  assert.match(textOf(resolving.match(/<p[^>]*\sdata-summary[\s>][\s\S]*?<\/p>/)?.[0] ?? ''), /^running/);
});

test('given a revision that failed as exceeded on its budget and one that failed as interrupted, when the list is requested, then both read failed and the reasons name the budget and the interruption', async () => {
  const store = Store.open(':memory:');
  const stop = (runId: string, number: number, failure: RevisionFailureRecord): void => {
    store.runs.insertRun(sampleRun(runId));
    const start = store.workloads.startRevision(
      { repository: 'forge', number, url: `https://github.com/rameezk/forge/pull/${number}` },
      [],
      runId,
      '2026-09-21T10:00:00.000Z',
      10,
    );
    assert.ok('started' in start);
    store.workloads.endRevision(start.started, 'failed', '2026-09-21T10:03:20.000Z', failure);
  };
  stop('over', 1, { reason: 'exceeded', detail: 'budget' });
  stop('cut', 2, { reason: 'interrupted', detail: null });
  const body = await (
    await createApp({ store, transcripts: new FileTranscriptSource(mkdtempSync(join(tmpdir(), 'forge-transcripts-'))), css: '', logo: '', idiomorph: '', client: '' }).request('/workloads?range=any')
  ).text();
  const row = (id: string): string => textOf(body.match(new RegExp(`<tr[^>]*\\sdata-run="${id}"[\\s\\S]*?</tr>`))?.[0] ?? '');

  assert.match(row('over'), /failed Exceeded: budget/);
  assert.match(row('cut'), /failed Interrupted/);
});
