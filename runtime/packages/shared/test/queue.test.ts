import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readQueue,
  Store,
  type Mergeable,
  type Queue,
  type QueueSettings,
  type Ticket,
  type UnblockedTicket,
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
  disk: () => ({ space: 1, inodes: 1 }),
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

const waitsOn = (...blockers: (number | [string, number])[]): Partial<Ticket> => ({
  blocked: true,
  blockedBy: blockers.map((blocker) => {
    const [repository, number] = typeof blocker === 'number' ? ['forge', blocker] : blocker;
    return { github: `rameezk/${repository}`, number, url: `https://github.com/rameezk/${repository}/issues/${number}` };
  }),
});

type Chain = { [ticket: string]: Chain };

const chain = (unblocks: readonly UnblockedTicket[]): Chain =>
  Object.fromEntries(
    unblocks.map(({ repository, number, alsoNeeds, shownAbove, unblocks: next }) => [
      `${repository}#${number}${alsoNeeds.length === 0 ? '' : ` also needs ${alsoNeeds.map((other) => `${other.repository}#${other.number}`).join(', ')}`}${shownAbove ? ' (shown above)' : ''}`,
      chain(next),
    ]),
  );

const chains = ({ running, entries }: Queue): [string, Chain][] =>
  [...running, ...entries].map(({ repository, number, unblocks }) => [`${repository}#${number}`, chain(unblocks)]);

const start = (store: Store, number: number): void => {
  store.workloads.startDispatch(
    { repository: 'forge', number, url: ticket(number).url },
    `run-${number}`,
    NOW,
    10,
    null,
  );
};

test('given a running ticket that blocks a queued ticket which blocks another, when the queue is read, then both are chained in turn behind the running ticket and neither has a place in the order', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(1)), ticket(3, waitsOn(2))]);
  start(store, 1);

  const queue = readQueue(store, settings(), NOW);

  assert.deepEqual(chains(queue), [['forge#1', { 'forge#2': { 'forge#3': {} } }]]);
});

test('given a queued ticket blocked by numbered tickets in two repositories, a ticket not handed off and one forge cannot read, when the queue is read, then it is behind both numbered tickets, each time naming the other blockers', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, { forgeReady: false })]);
  poll(store, 'dotfiles', [
    ticket(3),
    ticket(4, { ...waitsOn(1, ['dotfiles', 3], 2), unreadableBlockers: 1 }),
  ]);

  const queue = readQueue(store, settings(), NOW);

  assert.deepEqual(chains(queue), [
    ['forge#1', { 'dotfiles#4 also needs dotfiles#3, forge#2': {} }],
    ['dotfiles#3', { 'dotfiles#4 also needs forge#1, forge#2': {} }],
  ]);
  assert.deepEqual(queue.entries.flatMap(({ unblocks }) => unblocks.map(({ unreadableBlockers }) => unreadableBlockers)), [1, 1]);
});

test('given blocked tickets that are not queued, when the queue is read, then none is chained behind its blocker', () => {
  const store = Store.open(':memory:');
  const octocat = { login: 'octocat', avatarUrl: 'https://avatars.githubusercontent.com/octocat' };
  poll(store, 'forge', [
    ticket(1),
    ticket(2, { ...waitsOn(1), forgeReady: false }),
    ticket(3, { ...waitsOn(1), forHuman: true }),
    ticket(4, { ...waitsOn(1), assignees: [octocat] }),
    ticket(5, waitsOn(2)),
  ]);

  assert.deepEqual(chains(readQueue(store, settings(), NOW)), [['forge#1', {}]]);
});

test('given two queued tickets that block each other behind a numbered ticket, when the queue is read, then each chain ends before a ticket already in it', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(1, 3)), ticket(3, waitsOn(1, 2))]);

  assert.deepEqual(chains(readQueue(store, settings(), NOW)), [
    [
      'forge#1',
      {
        'forge#2 also needs forge#3': { 'forge#3 also needs forge#1': {} },
        'forge#3 also needs forge#2': {},
      },
    ],
  ]);
});

test('given due and running revisions and conflict resolutions of pull requests closing tickets that others wait on, when the queue is read, then each chains the waiting tickets once and names none of the closed tickets as also needed', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [
    ticket(1, { forgeReady: false }),
    ticket(2, { forgeReady: false }),
    ticket(3, waitsOn(1, 2)),
  ]);
  poll(store, 'dotfiles', [ticket(4, { forgeReady: false }), ticket(5, waitsOn(['dotfiles', 4]))]);
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z', closes: [1, 2] });
  watch(store, 'dotfiles', 60, { mergeable: 'CONFLICTING', closes: [4] });

  const behindBoth = [
    ['dotfiles#60', { 'dotfiles#5': {} }],
    ['forge#50', { 'forge#3': {} }],
  ];
  assert.deepEqual(chains(readQueue(store, settings(), NOW)), behindBoth);

  const pull = { repository: 'forge', number: 50, url: 'https://github.com/rameezk/forge/pull/50' };
  store.workloads.startRevision(pull, [1, 2], 'run-50', NOW, 10);

  assert.deepEqual(chains(readQueue(store, settings(), NOW)), behindBoth.toReversed());
});

test('given a ticket reached through two blockers in one chain, when the queue is read, then what it unblocks is listed once and the later appearance says so', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(1)), ticket(3, waitsOn(1)), ticket(4, waitsOn(2, 3)), ticket(5, waitsOn(4))]);

  const queue = readQueue(store, settings(), NOW);

  assert.deepEqual(chains(queue), [
    [
      'forge#1',
      {
        'forge#2': { 'forge#4 also needs forge#3': { 'forge#5': {} } },
        'forge#3': { 'forge#4 also needs forge#2 (shown above)': {} },
      },
    ],
  ]);
  assert.deepEqual(queue.entries.map(({ unblockedCount }) => unblockedCount), [4]);
});

const listed = (unblocks: readonly UnblockedTicket[]): number =>
  unblocks.reduce((total, next) => total + 1 + listed(next.unblocks), 0);

test('given queued tickets each blocked by every earlier one, when the queue is read, then a chain lists one line for each blocking link', () => {
  const store = Store.open(':memory:');
  const numbers = Array.from({ length: 16 }, (_, index) => index + 1);
  poll(store, 'forge', numbers.map((number) => ticket(number, number === 1 ? {} : waitsOn(...numbers.slice(0, number - 1)))));

  const [first] = readQueue(store, settings(), NOW).entries;

  assert.equal(listed(first!.unblocks), (16 * 15) / 2);
  assert.equal(first!.unblockedCount, 15);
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

test('given a held ticket and a held revision that others wait on, when the queue is read, then each held entry chains the waiting tickets', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(1))]);
  poll(store, 'dotfiles', [ticket(3, { forgeReady: false }), ticket(4, waitsOn(['dotfiles', 3]))], ['GitHub Actions can approve pull requests']);
  failPoll(store, 'forge');
  watch(store, 'dotfiles', 60, { feedbackAt: '2026-09-29T11:00:00.000Z', closes: [3] });

  const { held } = readQueue(store, settings(), NOW);

  assert.deepEqual(
    held.map(({ repository, number, unblocks }) => [`${repository}#${number}`, chain(unblocks)]),
    [
      ['dotfiles#60', { 'dotfiles#4': {} }],
      ['forge#1', { 'forge#2': {} }],
    ],
  );
});

const groups = ({ blockers }: Queue): [string, string, Chain][] =>
  blockers.map(({ state, ticket: blocker, unblocks }) => [state, blocker === null ? 'unreadable' : `${blocker.repository}#${blocker.number}`, chain(unblocks)]);

test('given queued tickets blocked by a ticket in review, a failed one, an assigned one, one not handed off and ones forge cannot read, when the queue is read, then each blocker is in its own group in that order with what it holds up behind it', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [
    ticket(1, { forgeReady: false }),
    ticket(2, { assignees: [{ login: 'octocat', avatarUrl: '' }] }),
    ticket(3, { forgeReady: false }),
    ticket(4, { forgeReady: false }),
    ticket(11, waitsOn(1)),
    ticket(12, waitsOn(2)),
    ticket(13, waitsOn(3)),
    ticket(14, waitsOn(4)),
    ticket(15, { blocked: true, unreadableBlockers: 1 }),
    ticket(16, waitsOn(['elsewhere', 9])),
    ticket(17, waitsOn(15)),
  ]);
  leaveOpenPullRequest(store, 4);
  start(store, 3);
  store.workloads.endDispatch(store.workloads.listDispatches(NOW).find(({ number }) => number === 3)!.id, { state: 'failed', reason: 'errored', detail: 'boom' }, NOW);

  const queue = readQueue(store, settings(), NOW);

  assert.deepEqual(groups(queue), [
    ['in-review', 'forge#4', { 'forge#14': {} }],
    ['failed', 'forge#3', { 'forge#13': {} }],
    ['person', 'forge#2', { 'forge#12': {} }],
    ['not-handed-off', 'forge#1', { 'forge#11': {} }],
    ['outside', 'rameezk/elsewhere#9', { 'forge#16': {} }],
    ['outside', 'unreadable', { 'forge#15': { 'forge#17': {} } }],
  ]);
  assert.deepEqual(summary(queue), []);
});

test('given a blocker not handed off, when a maintainer hands it off and the next sync polls its repository, then it and its chain move into the numbered entries', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { forgeReady: false }), ticket(2, waitsOn(1))]);
  assert.deepEqual(groups(readQueue(store, settings(), NOW)), [['not-handed-off', 'forge#1', { 'forge#2': {} }]]);

  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(1))]);
  const queue = readQueue(store, settings(), NOW);

  assert.deepEqual(chains(queue), [['forge#1', { 'forge#2': {} }]]);
  assert.deepEqual(groups(queue), []);
});

test('given blockers that are running, held, closed by a due revision or queued behind another, when the queue is read, then none is listed as a blocker outside the queue', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, { forgeReady: false }), ticket(3, waitsOn(1)), ticket(4, waitsOn(3, 2))]);
  poll(store, 'dotfiles', [ticket(5), ticket(6, waitsOn(['dotfiles', 5]))], ['no required checks']);
  start(store, 1);
  watch(store, 'forge', 50, { closes: [2], feedbackAt: '2026-09-29T11:00:00.000Z' });

  assert.deepEqual(groups(readQueue(store, settings(), NOW)), []);
});

test('given blockers for a person, not handed off, awaiting approval again and unlabelled, when the queue is read, then each says what would clear it', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [
    ticket(1, { forHuman: true, forgeReady: false }),
    ticket(2, { assignees: [{ login: 'octocat', avatarUrl: '' }] }),
    ticket(3, { forgeReady: false }),
    ticket(4, { forgeReady: false, awaitingRedispatch: true }),
    ticket(10, waitsOn(1, 2, 3, 4, 5)),
  ]);

  assert.deepEqual(
    readQueue(store, settings(), NOW).blockers.map(({ ticket: blocker, state, clears }) => [blocker?.number, state, clears]),
    [
      [1, 'person', 'Clears when a person finishes it and closes it'],
      [2, 'person', 'Assigned to octocat; clears when it is closed or unassigned and handed off'],
      [3, 'not-handed-off', 'Apply forge:ready to hand it off'],
      [4, 'not-handed-off', 'Needs approving again: a maintainer removes and reapplies ready-for-agent'],
      [5, 'not-handed-off', 'Label it ready-for-agent, then apply forge:ready'],
    ],
  );
});

test('given a failed blocker that is no longer labelled ready-for-agent, when the queue is read, then it is Failed and says to label it again before retrying', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(2, waitsOn(1))]);
  start(store, 1);
  store.workloads.endDispatch(store.workloads.listDispatches(NOW)[0]!.id, { state: 'failed', reason: 'errored', detail: 'boom' }, NOW);

  assert.deepEqual(
    readQueue(store, settings(), NOW).blockers.map(({ state, clears }) => [state, clears]),
    [['failed', 'Label it ready-for-agent, then apply forge:ready to retry']],
  );
});

for (const [scarce, free] of [['space', { space: 0.09, inodes: 0.5 }], ['inodes', { space: 0.5, inodes: 0.09 }]] as const) {
  test(`given less than 10% of the disk's ${scarce} is free, when the queue is read, then new work is held for the low disk and the entries are unchanged`, () => {
    const store = Store.open(':memory:');
    poll(store, 'forge', [ticket(1), ticket(2)]);

    const queue = readQueue(store, settings({ disk: () => free }), NOW);

    assert.deepEqual(queue.newWorkHeld, { reason: 'low-disk' });
    assert.deepEqual(queue.entries, readQueue(store, settings(), NOW).entries);
  });
}

test('given 10% of both space and inodes is free, when the queue is read, then new work is not held', () => {
  const queue = readQueue(Store.open(':memory:'), settings({ disk: () => ({ space: 0.1, inodes: 0.1 }) }), NOW);

  assert.equal(queue.newWorkHeld, null);
});
