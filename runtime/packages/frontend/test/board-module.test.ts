import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { RefinementRequest, Ticket } from '@forge/shared';
import { readBoard, type BoardSettings } from '../src/board.ts';
import { runRecord } from './fixtures.ts';

const NOW = new Date('2026-09-30T12:00:00.000Z');

const settings: BoardSettings = { gradingRepositories: [], autoMergeRepositories: [], dispatchOrder: 'urgency', repositoryPriorities: {} };

const issue = (repository: string, number: number) => `https://github.com/rameezk/${repository}/issues/${number}`;

const ticket = (repository: string, number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: issue(repository, number),
  parent: null,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: false,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...overrides,
});

const request = (repository: string, number: number): RefinementRequest => ({ number, title: `Request ${number}`, url: issue(repository, number), createdAt: '2026-09-28T10:00:00.000Z' });

const seed = (store: Store, repository: string, tickets: Ticket[], requests: RefinementRequest[] = []): void =>
  store.frontier.replaceFrontier({ repository, github: `rameezk/${repository}`, polledAt: '2026-09-30T08:15:00.000Z', requests, tickets, closed: [] });

const opened = (store: Store, repository: string, number: number, pullRequest: number): void => {
  const start = store.workloads.startDispatch({ repository, number, url: issue(repository, number) }, `run-${number}`, '2026-09-30T08:00:00.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: pullRequest, url: `https://github.com/rameezk/${repository}/pull/${pullRequest}` } }, '2026-09-30T08:30:00.000Z');
};

const revising = (store: Store, repository: string, ticketNumber: number, pullRequest: number, startedAt = '2026-09-30T11:59:00.000Z'): void => {
  const start = store.workloads.startRevision(
    { repository, number: pullRequest, url: `https://github.com/rameezk/${repository}/pull/${pullRequest}` },
    [ticketNumber],
    `revision-${pullRequest}`,
    startedAt,
    Number.POSITIVE_INFINITY,
  );
  assert.ok('started' in start);
};

const cards = (lane: { stages: Record<string, { ticket: { number: number } }[]> }): Record<string, number[]> =>
  Object.fromEntries(Object.entries(lane.stages).flatMap(([stage, held]) => (held.length === 0 ? [] : [[stage, held.map(({ ticket: { number } }) => number)]])));

test('given requests and tickets in several stages across two repositories and a running revision, when the board is read, then each repository has a lane with its cards by stage, the revised ticket is only in Running, and the totals add the lanes up', () => {
  const store = Store.open(':memory:');
  opened(store, 'forge', 4, 40);
  opened(store, 'forge', 5, 50);
  revising(store, 'forge', 5, 50);
  seed(
    store,
    'forge',
    [ticket('forge', 1, { blocked: true }), ticket('forge', 2, { forHuman: true }), ticket('forge', 3, { forgeReady: true }), ticket('forge', 4), ticket('forge', 5)],
    [request('forge', 6)],
  );
  seed(store, 'site', [ticket('site', 7)], [request('site', 8)]);

  const board = readBoard(store, settings, NOW);

  assert.deepEqual(
    Object.fromEntries(board.lanes.map((lane) => [lane.repository, cards(lane)])),
    {
      forge: { 'to-refine': [6], blocked: [1], 'ready-for-human': [2], 'waiting-for-slot': [3], running: [5], 'in-review': [4] },
      site: { 'to-refine': [8], 'ready-for-agent': [7] },
    },
  );
  assert.deepEqual(board.totals, { 'to-refine': 2, blocked: 1, 'ready-for-human': 1, 'ready-for-agent': 1, 'waiting-for-slot': 1, running: 1, 'in-review': 1, failed: 0, done: 0 });
  assert.doesNotMatch(JSON.stringify(board), /<[a-z/!]/i);
});

test('given a running revision and a failed dispatch whose runs are stored, and a live dispatch whose run is not, when the board is read, then each card names its stored run and the running one counts from its harness start', () => {
  const store = Store.open(':memory:');
  opened(store, 'forge', 1, 10);
  revising(store, 'forge', 1, 10);
  store.runs.insertRun(runRecord({ id: 'revision-10', startTime: '2026-09-30T11:59:10.000Z', harnessStartTime: '2026-09-30T11:59:30.000Z' }));
  const failed = store.workloads.startDispatch({ repository: 'forge', number: 2, url: issue('forge', 2) }, 'run-2', '2026-09-30T08:00:00.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in failed);
  store.workloads.endDispatch(failed.started, { state: 'failed', reason: 'errored', detail: null }, '2026-09-30T08:30:00.000Z');
  store.runs.insertRun(runRecord({ id: 'run-2' }));
  const unstored = store.workloads.startDispatch({ repository: 'forge', number: 3, url: issue('forge', 3) }, 'run-3', '2026-09-30T11:59:45.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in unstored);
  seed(store, 'forge', [ticket('forge', 1), ticket('forge', 2), ticket('forge', 3)]);

  const [lane] = readBoard(store, settings, NOW).lanes;

  assert.deepEqual(
    [...(lane?.stages.running ?? []), ...(lane?.stages.failed ?? [])].map(({ ticket: { number }, runId, workload }) => [number, runId, workload?.startedAt ?? null]),
    [
      [1, 'revision-10', '2026-09-30T11:59:30.000Z'],
      [3, null, '2026-09-30T11:59:45.000Z'],
      [2, 'run-2', null],
    ],
  );
});

test('given tickets of two specs, a request and a ticket with no spec, when the board is read, then the lane groups its cards into spec bands by spec number with the unspecced cards last', () => {
  const store = Store.open(':memory:');
  const spec = (number: number) => ({ number, title: `Spec ${number}`, url: issue('forge', number) });
  seed(store, 'forge', [ticket('forge', 1, { parent: spec(90) }), ticket('forge', 2), ticket('forge', 3, { parent: spec(80) }), ticket('forge', 4, { parent: spec(90), blocked: true })], [request('forge', 5)]);

  const [lane] = readBoard(store, settings, NOW).lanes;

  assert.deepEqual(
    lane?.specBands.map((band) => [band.spec?.number ?? null, band.count, cards(band)]),
    [
      [80, 1, { 'ready-for-agent': [3] }],
      [90, 2, { blocked: [4], 'ready-for-agent': [1] }],
      [null, 2, { 'to-refine': [5], 'ready-for-agent': [2] }],
    ],
  );
});

test('given one ticket forge has attempted and one it has not, when the board is read, then only the attempted card says it has attempts', () => {
  const store = Store.open(':memory:');
  opened(store, 'forge', 1, 10);
  store.runs.insertRun(runRecord({ id: 'run-1', ticket: { repository: 'forge', number: 1, url: issue('forge', 1) } }));
  seed(store, 'forge', [ticket('forge', 1), ticket('forge', 2)]);

  const [lane] = readBoard(store, settings, NOW).lanes;

  assert.deepEqual(
    Object.values(lane?.stages ?? {}).flat().map(({ ticket: { number }, attempted }) => [number, attempted]),
    [
      [2, false],
      [1, true],
    ],
  );
});

test('given queued tickets in two repositories and a box that ranks one repository first, when the board is read, then that lane leads and each stage holds its cards in start order', () => {
  const store = Store.open(':memory:');
  seed(store, 'forge', [ticket('forge', 1, { forgeReady: true, createdAt: '2026-09-28T11:00:00.000Z' }), ticket('forge', 2, { forgeReady: true })]);
  seed(store, 'site', [ticket('site', 3, { forgeReady: true })]);

  const { lanes } = readBoard(store, { ...settings, repositoryPriorities: { site: 1 } }, NOW);

  assert.deepEqual(
    lanes.map((lane) => [lane.repository, cards(lane)]),
    [
      ['site', { 'waiting-for-slot': [3] }],
      ['forge', { 'waiting-for-slot': [2, 1] }],
    ],
  );
});
