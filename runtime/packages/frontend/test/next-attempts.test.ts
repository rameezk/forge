import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type RunRecord } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { linksIn, textOf } from './html.ts';

const GITHUB = 'https://github.com/rameezk/forge';
const TICKET = { repository: 'forge', number: 42, url: `${GITHUB}/issues/42` };
const PULL_REQUEST = { number: 7, url: `${GITHUB}/pull/7` };
const TITLE = { title: 'All attempts opens under /next', spec: { number: 38, title: 'Dashboard redesign', url: `${GITHUB}/issues/38` } };

const attempt = (id: string, day: number, fields: Partial<RunRecord> = {}): RunRecord =>
  runRecord({
    id,
    worker: 'builder',
    ticket: TICKET,
    startTime: `2026-09-${day}T10:00:00.000Z`,
    endTime: `2026-09-${day}T10:10:00.000Z`,
    costUsd: 1.5,
    ...fields,
  });

const dispatch = (store: Store, run: RunRecord, end: Parameters<Store['workloads']['endDispatch']>[1]): number => {
  store.runs.insertRun(run);
  const started = store.workloads.startDispatch(TICKET, run.id, run.startTime, 100, null, TITLE);
  assert.ok('started' in started);
  store.workloads.endDispatch(started.started, end, run.endTime!);
  return started.started;
};

const pullRequestTarget = { repository: 'forge', ...PULL_REQUEST };

const retried = (store = Store.open(':memory:')): Store => {
  dispatch(store, attempt('run-failed', 21, { status: 'error', counters: { toolCalls: 10, failedToolResults: 5, retries: 1, compactions: 2 } }), {
    state: 'failed',
    reason: 'check-failed',
    detail: 'lint',
  });
  const landed = dispatch(store, attempt('run-landed', 22), { state: 'done', pullRequest: PULL_REQUEST });

  const revision = attempt('run-revision', 23, { ticket: null, costUsd: 0.25 });
  store.runs.insertRun(revision);
  const revising = store.workloads.startRevision(pullRequestTarget, [TICKET.number], revision.id, revision.startTime, 100);
  assert.ok('started' in revising);
  store.workloads.endRevision(revising.started, 'done', revision.endTime!);

  const resolving = store.workloads.startConflictResolution(pullRequestTarget, [TICKET.number], 'never-ran', '2026-09-24T10:00:00.000Z', 100, { headSha: 'head-a', defaultSha: 'default-a' });
  assert.ok('started' in resolving);
  store.workloads.failConflictResolutionStart(resolving.started, 'no devShell', '2026-09-24T10:01:00.000Z');

  store.workloads.recordPullRequest(landed, { state: 'merged', settledAt: '2026-09-25T10:00:00.000Z', rework: 0 });
  return store;
};

const bodyOf = async (store: Store, path: string): Promise<string> => {
  const response = await appOver(store).request(path);
  assert.equal(response.status, 200, path);
  return response.text();
};

const CURRENT = '/tickets/forge/42';
const NEXT = `/next${CURRENT}`;

const ROW = /<tr[^>]*\sdata-(attempt|revision|conflict-resolution|failed-start)="([^"]*)"[^>]*>([\s\S]*?)<\/tr>/g;
const CELL = /<td[^>]*\sdata-field="([^"]*)"[^>]*>([\s\S]*?)<\/td>/g;

const rowsOf = (body: string) =>
  [...body.matchAll(ROW)].map(([, kind, id, row]) => ({
    kind,
    id: kind === 'failed-start' ? 'start' : id,
    cells: Object.fromEntries([...row!.matchAll(CELL)].map(([, field, cell]) => [field!, textOf(cell!)])),
  }));

const headingsOf = (body: string): string[] => [...body.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(([, cell]) => textOf(cell!));

test('given a ticket with a failed run and a later run that landed, when its All attempts page is opened in both UIs, then both list the same runs with the same outcomes and figures', async () => {
  const store = retried();

  const current = await bodyOf(store, CURRENT);
  const next = await bodyOf(store, NEXT);

  const rows = rowsOf(next);
  assert.deepEqual(rows, rowsOf(current));
  assert.deepEqual(rows.map(({ kind, id }) => [kind, id]), [
    ['attempt', 'run-landed'],
    ['revision', 'run-revision'],
    ['failed-start', 'start'],
    ['attempt', 'run-failed'],
  ]);
  assert.equal(rows[3]!.cells['outcome'], 'failed harness error Required check failed: lint');
  assert.equal(rows[0]!.cells['pull-request'], '#7 merged');
  assert.deepEqual(headingsOf(next), headingsOf(current));
  for (const body of [current, next]) {
    assert.match(textOf(body), /All attempts opens under \/next forge #42 Spec #38 Dashboard redesign/);
    assert.match(body, new RegExp(`href="${GITHUB}/issues/38"`));
    assert.match(body, new RegExp(`href="${GITHUB}/pull/7"`));
  }
  assert.match(next, /<nav data-menu-bar/);
});

const hrefOf = (body: string, attribute: string): string | undefined =>
  body.match(new RegExp(`<a\\s[^>]*\\b${attribute}\\b[^>]*>`))?.[0].match(/href="([^"]*)"/)?.[1];

test('given the All attempts page under /next, when the operator follows an attempt, then its run page opens under /next', async () => {
  const store = retried();
  const app = appOver(store);

  const body = await bodyOf(store, NEXT);
  const followed = linksIn(body).filter(([, href]) => href.includes('/runs/')).map(([, href]) => href);

  assert.deepEqual(followed, ['/next/runs/run-landed', '/next/runs/run-revision', '/next/runs/run-failed']);
  for (const href of followed) {
    const run = await app.request(href);
    assert.equal(run.status, 200, href);
    assert.equal(hrefOf(await run.text(), 'data-ui-switch'), href.slice('/next'.length));
  }
  assert.deepEqual(linksIn(body).find(([text]) => text === '&larr; Board'), ['&larr; Board', '/next/board']);
});

test('given a run page under /next, when the operator follows All attempts and then the switch, then the same page opens in each UI', async () => {
  const store = retried();

  const link = hrefOf(await bodyOf(store, '/next/runs/run-failed'), 'data-attempts');
  assert.equal(link, NEXT);
  assert.equal(hrefOf(await bodyOf(store, link), 'data-ui-switch'), CURRENT);
  assert.equal(hrefOf(await bodyOf(store, CURRENT), 'data-ui-switch'), NEXT);
});

test('given the All attempts page open under /next, when another attempt starts, then the page is told to refresh', async (t) => {
  const path = join(mkdtempSync(join(tmpdir(), 'forge-attempts-')), 'forge.sqlite');
  const writer = retried(Store.open(path));
  const app = appOver(Store.open(path), undefined, { checkIntervalMs: 5 });
  const version = (await (await app.request(NEXT)).text()).match(/data-version="([^"]*)"/)![1]!.replaceAll('&quot;', '"');

  const stream = await app.request(`/events?${new URLSearchParams({ page: NEXT, version })}`);
  assert.equal(stream.status, 200);
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel());

  dispatch(writer, attempt('run-again', 26), { state: 'failed', reason: 'errored', detail: null });

  assert.equal((await reader.read()).value, `event: change\ndata: ${NEXT}\n\n`);
});

test('given a ticket with no attempts, when its All attempts page is opened under /next, then it says so as the current page does', async () => {
  const app = appOver(Store.open(':memory:'));

  for (const path of [CURRENT, NEXT]) {
    const body = await (await app.request(path)).text();
    assert.match(textOf(body), /forge #42 No attempts have run against this ticket\./, path);
  }
  assert.equal((await app.request('/next/tickets/forge/042')).status, 404);
});

test('given an attempted ticket on the Board under /next, when the operator follows its attempts, then its All attempts page opens under /next', async () => {
  const store = retried();
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: '2026-09-26T10:00:00.000Z',
    requests: [],
    closed: [],
    tickets: [{ ...TICKET, title: TITLE.title, parent: null, createdAt: '2026-09-20T10:00:00.000Z', forgeReady: true, blocked: false, forHuman: false, unreadableBlockers: 0, blockedBy: [], assignees: [] }],
  });

  assert.equal(hrefOf(await bodyOf(store, '/next/board'), 'data-attempts'), NEXT);
  assert.equal(hrefOf(await bodyOf(store, '/'), 'data-attempts'), CURRENT);
});
