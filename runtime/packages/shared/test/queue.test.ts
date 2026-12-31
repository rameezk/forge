import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readQueue,
  Store,
  type Mergeable,
  type Queue,
  type QueueSettings,
  type Ticket,
  type UrgencyLevel,
} from '../src/index.ts';

const NOW = '2026-09-29T12:00:00.000Z';

const WORKERS = { ticket: 'builder', feedback: 'builder', conflict: 'builder' };

const settings = (overrides: Partial<QueueSettings> = {}): QueueSettings => ({
  repositories: { forge: { on: WORKERS }, dotfiles: { on: WORKERS } },
  maxConcurrent: 10,
  maxOpenPullRequests: null,
  order: 'urgency',
  quietPeriodSeconds: 600,
  ...overrides,
});

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: `2026-09-28T10:00:${String(number % 60).padStart(2, '0')}Z`,
  forgeReady: true,
  forHuman: false,
  blocked: false,
  blockedBy: [],
  unreadableBlockers: 0,
  assignees: [],
  version: `v${number}`,
  ...overrides,
});

const poll = (store: Store, repository: string, tickets: Ticket[], branchRules: string[] | null = []): void => {
  const github = `rameezk/${repository}`;
  store.frontier.replaceFrontier({ repository, github, polledAt: NOW, tickets, closed: [], requests: [] });
  if (branchRules !== null) store.frontier.recordBranchRules({ repository, github, failures: branchRules });
};

const grade = (store: Store, repository: string, number: number, level: UrgencyLevel): void => {
  store.urgency.recordGrade({
    repository,
    number,
    version: `v${number}`,
    fingerprint: 'fingerprint',
    model: 'typesafe/jev-1.13',
    probabilities: { critical: 0.25, high: 0.25, normal: 0.25, low: 0.25 },
    score: 0.5,
    confidence: 0.9,
    level,
    uncertain: false,
    costUsd: 0,
    gradedAt: NOW,
  });
};

const watch = (
  store: Store,
  repository: string,
  number: number,
  { mergeable = 'MERGEABLE', feedbackAt = null, closes = [] }: { mergeable?: Mergeable; feedbackAt?: string | null; closes?: number[] },
): void => {
  store.workloads.recordWatchedPullRequests(repository, [
    {
      number,
      url: `https://github.com/rameezk/${repository}/pull/${number}`,
      closes,
      newestFeedbackAt: feedbackAt,
      mergeable,
      headSha: 'head',
      defaultSha: 'default',
      draft: false,
    },
  ]);
};

const summary = ({ entries }: Queue): string[] =>
  entries.map(({ kind, repository, number }) => `${kind} ${repository}#${number}`);

const failPoll = (store: Store, repository: string): void => {
  store.frontier.recordFrontierError({ repository, github: `rameezk/${repository}`, message: 'boom', failedAt: NOW });
};

const holds = ({ held }: Queue): [string, Queue['held'][number]['holds']][] =>
  held.map(({ repository, number, holds: reasons }) => [`${repository}#${number}`, reasons]);

test('given a due conflict resolution, a due revision and queued tickets of different urgency in several repositories, when the queue is read, then the conflict resolution is first, the revision second and the tickets follow in dispatch order', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3)]);
  poll(store, 'dotfiles', [ticket(4)]);
  grade(store, 'forge', 2, 'low');
  grade(store, 'forge', 3, 'high');
  grade(store, 'dotfiles', 4, 'critical');
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z' });
  watch(store, 'dotfiles', 60, { mergeable: 'CONFLICTING' });

  assert.deepEqual(summary(readQueue(store, settings(), NOW)), [
    'conflict-resolution dotfiles#60',
    'revision forge#50',
    'dispatch dotfiles#4',
    'dispatch forge#3',
    'dispatch forge#1',
    'dispatch forge#2',
  ]);
});

const waits = ({ entries }: Queue): [string, Queue['entries'][number]['wait']][] =>
  entries.map(({ repository, number, wait }) => [`${repository}#${number}`, wait]);

const leaveOpenPullRequest = (store: Store, number: number): void => {
  const at = '2026-09-29T09:00:00.000Z';
  const start = store.workloads.startDispatch(
    { repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` },
    `run-${number}`,
    at,
    10,
    null,
  );
  assert.ok('started' in start);
  store.workloads.endDispatch(
    start.started,
    { state: 'done', pullRequest: { number: number + 100, url: `https://github.com/rameezk/forge/pull/${number + 100}` } },
    at,
  );
};

test('given one review slot, three free running slots and a due revision, when the queue is read, then the revision and the first ticket can start and the rest wait on the review limit or on the running slots', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3)]);
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z' });
  leaveOpenPullRequest(store, 7);
  const reviewLimit = { reason: 'review-limit', open: 2, maxOpenPullRequests: 2 };

  assert.deepEqual(waits(readQueue(store, settings({ maxConcurrent: 3, maxOpenPullRequests: 2 }), NOW)), [
    ['forge#50', null],
    ['forge#1', null],
    ['forge#2', reviewLimit],
    ['forge#3', reviewLimit],
  ]);
  assert.deepEqual(waits(readQueue(store, settings({ maxConcurrent: 1, maxOpenPullRequests: 2 }), NOW)), [
    ['forge#50', null],
    ['forge#1', { reason: 'full', maxConcurrent: 1 }],
    ['forge#2', { reason: 'full', maxConcurrent: 1 }],
    ['forge#3', { reason: 'full', maxConcurrent: 1 }],
  ]);
});

test('given repositories whose default branch rules fail or were never checked, when the queue is read, then their due work is held for those failures, apart from the start order, and takes no slot', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)], ['GitHub Actions can approve pull requests']);
  poll(store, 'dotfiles', [ticket(2)]);
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z' });
  watch(store, 'notes', 60, { mergeable: 'CONFLICTING' });
  const repositories = { forge: { on: WORKERS }, dotfiles: { on: WORKERS }, notes: { on: WORKERS } };

  const queue = readQueue(store, settings({ repositories, maxConcurrent: 1 }), NOW);

  const failing = { reason: 'branch-rules', failures: ['GitHub Actions can approve pull requests'] };
  assert.deepEqual(holds(queue), [
    ['notes#60', [{ reason: 'branch-rules', failures: null }]],
    ['forge#50', [failing]],
    ['forge#1', [failing]],
  ]);
  assert.deepEqual(waits(queue), [['dotfiles#2', null]]);
});

test('given a ticket labelled forge:ready that is assigned, when the queue is read, then it has no entry and is named as assigned', () => {
  const store = Store.open(':memory:');
  const octocat = { login: 'octocat', avatarUrl: 'https://avatars.githubusercontent.com/octocat' };
  poll(store, 'forge', [ticket(1, { assignees: [octocat] }), ticket(2)]);

  const queue = readQueue(store, settings(), NOW);

  assert.deepEqual(summary(queue), ['dispatch forge#2']);
  assert.deepEqual(queue.assigned.map(({ repository, number, assignees }) => [repository, number, assignees]), [
    ['forge', 1, [octocat]],
  ]);
});

test('given a running dispatch, revision and conflict resolution, when the queue is read, then each is named as running with the title of its ticket and a ticket with its urgency grade, and none keeps a place in the start order', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3), ticket(4)]);
  grade(store, 'forge', 1, 'high');
  grade(store, 'forge', 4, 'low');
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z', closes: [2] });
  watch(store, 'forge', 60, { mergeable: 'CONFLICTING', closes: [3] });
  const pull = (number: number) => ({ repository: 'forge', number, url: `https://github.com/rameezk/forge/pull/${number}` });
  store.workloads.startDispatch({ repository: 'forge', number: 1, url: ticket(1).url }, 'run-1', '2026-09-29T11:59:57.000Z', 10, null);
  store.workloads.startRevision(pull(50), [2], 'run-2', '2026-09-29T11:59:58.000Z', 10);
  store.workloads.startConflictResolution(pull(60), [3], 'run-3', '2026-09-29T11:59:59.000Z', 10, { headSha: 'head', defaultSha: 'default' });

  const { running, entries } = readQueue(store, settings(), NOW);

  assert.deepEqual(
    running.map(({ kind, number, url, title, urgency }) => [kind, number, url, title, urgency?.level ?? null]),
    [
      ['dispatch', 1, ticket(1).url, 'Ticket 1', 'high'],
      ['revision', 50, pull(50).url, 'Ticket 2', null],
      ['conflict-resolution', 60, pull(60).url, 'Ticket 3', null],
    ],
  );
  assert.deepEqual(entries.filter(({ kind }) => kind !== 'dispatch'), []);
  assert.deepEqual(
    entries.map(({ number, title, urgency }) => [number, title, urgency?.level ?? null]),
    [
      [2, 'Ticket 2', null],
      [3, 'Ticket 3', null],
      [4, 'Ticket 4', 'low'],
    ],
  );
});

test('given due revisions of pull requests closing a ticket forge dispatched and no ticket forge knows, when the queue is read, then only the first carries a title', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', []);
  poll(store, 'dotfiles', []);
  const dispatched = { repository: 'forge', number: 7, url: ticket(7).url };
  const start = store.workloads.startDispatch(dispatched, 'run-7', NOW, 10, null, { title: 'Ticket 7', spec: null });
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'failed', reason: 'errored', detail: null }, NOW);
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z', closes: [7] });
  watch(store, 'dotfiles', 51, { feedbackAt: '2026-09-29T11:00:01.000Z', closes: [99] });

  assert.deepEqual(
    readQueue(store, settings(), NOW).entries.map(({ number, title }) => [number, title]),
    [
      [50, 'Ticket 7'],
      [51, null],
    ],
  );
});

const reasons = ({ entries }: Queue): [string, string][] =>
  entries.map(({ repository, number, reason }) => [`${repository}#${number}`, reason]);

test('given queued tickets with a certain, an uncertain and no urgency grade in repositories of different priority, when the queue is read, then each reason gives its urgency, its repository priority and its age', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, { createdAt: '2026-09-29T07:00:00Z' }), ticket(3, { createdAt: '2026-09-29T11:30:00Z' })]);
  poll(store, 'dotfiles', [ticket(4, { createdAt: '2026-09-27T11:00:00Z' })]);
  grade(store, 'forge', 1, 'high');
  grade(store, 'dotfiles', 4, 'high');

  const queue = readQueue(store, settings({ repositories: { forge: { on: WORKERS }, dotfiles: { on: WORKERS, priority: 2 } } }), NOW);

  assert.deepEqual(reasons(queue), [
    ['dotfiles#4', 'High urgency; repository priority 2; open 2 days'],
    ['forge#1', 'High urgency; open 1 day'],
    ['forge#2', 'No urgency grade, so ordered as normal; open 5 hours'],
    ['forge#3', 'No urgency grade, so ordered as normal; open under an hour'],
  ]);
});

const blockedBy = (number: number): Partial<Ticket> => ({
  blocked: true,
  blockedBy: [{ github: 'rameezk/forge', number, url: ticket(number).url }],
});

test('given queued tickets raised by the tickets they block, when the queue is read, then each reason names the ticket that raised its urgency, its repository priority or both', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3), ticket(4, blockedBy(1)), ticket(5, blockedBy(3))]);
  poll(store, 'dotfiles', [ticket(6, blockedBy(1)), ticket(7, blockedBy(2)), ticket(8, blockedBy(3))]);
  poll(store, 'vault', [ticket(9, blockedBy(3))]);
  grade(store, 'forge', 4, 'critical');
  grade(store, 'forge', 5, 'high');
  grade(store, 'dotfiles', 8, 'high');
  const repositories = { forge: { on: WORKERS }, dotfiles: { on: WORKERS, priority: 3 }, vault: { priority: 5 } };

  assert.deepEqual(reasons(readQueue(store, settings({ repositories }), NOW)), [
    ['forge#1', 'Raised to critical urgency by forge#4, which it blocks; raised to repository priority 3 by dotfiles#6, which it blocks; open 1 day'],
    ['forge#3', 'Raised to high urgency by forge#5, which it blocks; raised to repository priority 5 by vault#9, which it blocks; open 1 day'],
    ['forge#2', 'No urgency grade, so ordered as normal; raised to repository priority 3 by dotfiles#7, which it blocks; open 1 day'],
  ]);
});

test('given a queued ticket raised in both urgency and repository priority by one ticket it blocks, when the queue is read, then its reason names that ticket once', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  poll(store, 'dotfiles', [ticket(2, blockedBy(1))]);
  grade(store, 'dotfiles', 2, 'high');

  const queue = readQueue(store, settings({ repositories: { forge: { on: WORKERS }, dotfiles: { priority: 3 } } }), NOW);

  assert.deepEqual(reasons(queue), [['forge#1', 'Raised to high urgency and repository priority 3 by dotfiles#2, which it blocks; open 1 day']]);
});

test('given an assigned ticket and a younger queued ticket that would each raise their blocker, when the queue is read, then its reason names the queued one', () => {
  const store = Store.open(':memory:');
  const octocat = { login: 'octocat', avatarUrl: 'https://avatars.githubusercontent.com/octocat' };
  poll(store, 'forge', [ticket(1), ticket(2, { ...blockedBy(1), assignees: [octocat] }), ticket(3, blockedBy(1))]);
  grade(store, 'forge', 2, 'high');
  grade(store, 'forge', 3, 'high');

  assert.deepEqual(reasons(readQueue(store, settings(), NOW)), [['forge#1', 'Raised to high urgency by forge#3, which it blocks; open 1 day']]);
});

test('given room for two more dispatches and four queued tickets, when the queue is read, then all four keep their places and the review limit falls after the second', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3), ticket(4)]);
  leaveOpenPullRequest(store, 7);

  const queue = readQueue(store, settings({ maxConcurrent: 1, maxOpenPullRequests: 3 }), NOW);

  assert.deepEqual(summary(queue), ['dispatch forge#1', 'dispatch forge#2', 'dispatch forge#3', 'dispatch forge#4']);
  assert.equal(queue.reviewLimitAfter, 2);
});

test('given the review limit is reached or passed, a due revision and two queued tickets, when the queue is read, then the limit falls after the revision and before the first ticket', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2)]);
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z' });
  leaveOpenPullRequest(store, 7);
  leaveOpenPullRequest(store, 8);

  for (const maxOpenPullRequests of [2, 1]) {
    assert.equal(readQueue(store, settings({ maxOpenPullRequests }), NOW).reviewLimitAfter, 1);
  }
});

test('given a disabled review limit, or room for every queued ticket, when the queue is read, then the review limit falls nowhere', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2)]);
  leaveOpenPullRequest(store, 7);

  for (const maxOpenPullRequests of [null, 3]) {
    assert.equal(readQueue(store, settings({ maxOpenPullRequests }), NOW).reviewLimitAfter, null);
  }
});

test('given a repository whose last poll failed, with a due revision and a queued ticket, when the queue is read, then the ticket is held for that and the revision keeps its place', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  failPoll(store, 'forge');
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z' });

  const queue = readQueue(store, settings(), NOW);

  assert.deepEqual(summary(queue), ['revision forge#50']);
  assert.deepEqual(holds(queue), [['forge#1', [{ reason: 'poll-failed' }]]]);
});

test('given queued tickets and a due revision in repositories with no worker for tickets, when the queue is read, then the tickets are held for that and the revision keeps its place', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  poll(store, 'dotfiles', [ticket(2)]);
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z' });
  const repositories = { forge: { on: { feedback: 'builder' } } };

  const queue = readQueue(store, settings({ repositories }), NOW);

  assert.deepEqual(summary(queue), ['revision forge#50']);
  assert.deepEqual(holds(queue), [
    ['forge#1', [{ reason: 'no-ticket-worker' }]],
    ['dotfiles#2', [{ reason: 'no-ticket-worker' }]],
  ]);
});

test('given a ticket held for a failed poll, when the next sync polls its repository, then it takes its place in the start order and nothing is held', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  poll(store, 'dotfiles', [ticket(2)]);
  failPoll(store, 'forge');
  assert.deepEqual(summary(readQueue(store, settings(), NOW)), ['dispatch dotfiles#2']);

  poll(store, 'forge', [ticket(1)]);
  const queue = readQueue(store, settings(), NOW);

  assert.deepEqual(summary(queue), ['dispatch forge#1', 'dispatch dotfiles#2']);
  assert.deepEqual(queue.held, []);
});
