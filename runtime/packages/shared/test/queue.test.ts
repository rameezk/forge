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
  { mergeable = 'MERGEABLE', feedbackAt = null }: { mergeable?: Mergeable; feedbackAt?: string | null },
): void => {
  store.workloads.recordWatchedPullRequests(repository, [
    {
      number,
      url: `https://github.com/rameezk/${repository}/pull/${number}`,
      closes: [],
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

test('given repositories whose default branch rules fail or were never checked, when the queue is read, then their due work waits for that reason and takes no slot', () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)], ['GitHub Actions can approve pull requests']);
  poll(store, 'dotfiles', [ticket(2)]);
  watch(store, 'forge', 50, { feedbackAt: '2026-09-29T11:00:00.000Z' });
  watch(store, 'notes', 60, { mergeable: 'CONFLICTING' });
  const repositories = { forge: { on: WORKERS }, dotfiles: { on: WORKERS }, notes: { on: WORKERS } };
  const failing = { reason: 'branch-rules', failures: ['GitHub Actions can approve pull requests'] };

  assert.deepEqual(waits(readQueue(store, settings({ repositories, maxConcurrent: 1 }), NOW)), [
    ['notes#60', { reason: 'branch-rules', failures: null }],
    ['forge#50', failing],
    ['forge#1', failing],
    ['dotfiles#2', null],
  ]);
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
