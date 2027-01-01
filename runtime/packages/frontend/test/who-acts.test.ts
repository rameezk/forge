import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { RefinementRequest, Ticket } from '@forge/shared';
import { readWhoActs, type Who, type WhoActsCounts, type WhoActsSettings } from '../src/who-acts.ts';

const NOW = '2026-11-01T11:00:00.000Z';

const settings: WhoActsSettings = { gradingRepositories: [], autoMergeRepositories: [], feedbackRepositories: [], dispatchOrder: 'urgency', repositoryPriorities: {} };

const issueUrl = (number: number): string => `https://github.com/rameezk/forge/issues/${number}`;
const pullUrl = (number: number): string => `https://github.com/rameezk/forge/pull/${number}`;

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: issueUrl(number),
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

const someone = { login: 'someone', avatarUrl: 'https://avatars.githubusercontent.com/u/1' };

const request = (number: number): RefinementRequest => ({ number, title: `Request ${number}`, url: issueUrl(number), createdAt: '2026-09-28T10:00:00.000Z' });

const frontier = (store: Store, tickets: Ticket[], requests: RefinementRequest[] = []): void =>
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-11-01T10:00:00.000Z', requests, tickets, closed: [] });

const dispatched = (store: Store, number: number, startedAt = '2026-11-01T10:00:00.000Z'): number => {
  const start = store.workloads.startDispatch({ repository: 'forge', number, url: issueUrl(number) }, `run-${number}`, startedAt, Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  return start.started;
};

const opened = (store: Store, number: number, pullRequest: number): void => {
  store.workloads.endDispatch(dispatched(store, number), { state: 'done', pullRequest: { number: pullRequest, url: pullUrl(pullRequest) } }, '2026-11-01T10:30:00.000Z');
};

const failed = (store: Store, number: number): void => {
  store.workloads.endDispatch(dispatched(store, number), { state: 'failed', reason: 'errored', detail: null }, '2026-11-01T10:30:00.000Z');
};

const watch = (store: Store, ...pulls: (number | [number, string])[]): void =>
  store.workloads.recordWatchedPullRequests(
    'forge',
    pulls.map((pull) => {
      const [number, newestFeedbackAt] = typeof pull === 'number' ? [pull, null] : pull;
      return { number, url: pullUrl(number), closes: [], newestFeedbackAt, mergeable: 'MERGEABLE' as const, headSha: `head-${number}`, draft: false, defaultSha: 'main0' };
    }),
  );

const revising = (store: Store, pullRequest: number, tickets: number[]): void => {
  const start = store.workloads.startRevision({ repository: 'forge', number: pullRequest, url: pullUrl(pullRequest) }, tickets, `revision-${pullRequest}`, '2026-11-01T10:59:00.000Z', Number.POSITIVE_INFINITY);
  assert.ok('started' in start);
};

const grade = (store: Store, number: number, headSha: string): void =>
  store.grades.recordRiskGrade({
    repository: 'forge',
    number,
    headSha,
    fingerprint: 'typesafe/jev-1.13:abc',
    model: 'typesafe/jev-1.13',
    probabilities: { trivial: 0.05, low: 0.9, moderate: 0.03, high: 0.02 },
    score: 0.2,
    confidence: 0.9,
    level: 'low',
    uncertain: false,
    costUsd: 0.25,
    gradedAt: '2026-11-01T09:30:00.000Z',
  });

const live = (store: Store): void => {
  for (let index = 0; index < 20; index += 1) {
    grade(store, 900 + index, `old-${index}`);
    store.grades.settleRiskGrade({ repository: 'forge', number: 900 + index, headSha: `old-${index}` }, 'merged', '2026-10-01T10:00:00.000Z');
  }
};

const willAutoMerge = (store: Store, number: number): void => {
  grade(store, number, `head-${number}`);
  store.autoMerge.recordAutoMergeVerdict('forge', number, `head-${number}`, { verdict: { kind: 'waits', gates: [{ key: 'checks-pending', detail: '1 check pending' }] }, conclusion: 'neutral', checkRunId: number });
};

interface Case {
  given: string;
  settings?: Partial<WhoActsSettings>;
  seed: (store: Store) => void;
  expected: Record<number, Who>;
  counts: WhoActsCounts;
}

const CASES: Case[] = [
  {
    given: 'a pull request forge will not merge by itself, a failed ticket, a ready-for-human ticket, a ready-for-agent ticket with no standing approval and a request',
    seed: (store) => {
      failed(store, 2);
      watch(store, 1);
      frontier(store, [ticket(2, { forgeReady: true }), ticket(3, { forHuman: true }), ticket(4)], [request(5)]);
    },
    expected: { 1: 'needs-a-person', 2: 'needs-a-person', 3: 'needs-a-person', 4: 'needs-a-person', 5: 'needs-a-person' },
    counts: { needsAPerson: 5, withForge: 0, failed: 1 },
  },
  {
    given: 'a running workload, a queued ticket with an open blocker, and pull requests forge will auto-merge, has not decided on and is revising',
    settings: { gradingRepositories: ['forge'], autoMergeRepositories: ['forge'] },
    seed: (store) => {
      live(store);
      dispatched(store, 2, '2026-11-01T10:59:00.000Z');
      watch(store, 11, 12, 13);
      willAutoMerge(store, 11);
      revising(store, 13, []);
      frontier(store, [ticket(2, { forgeReady: true }), ticket(3, { forgeReady: true, blocked: true })]);
    },
    expected: { 2: 'with-forge', 3: 'with-forge', 11: 'with-forge', 12: 'with-forge', 13: 'with-forge' },
    counts: { needsAPerson: 0, withForge: 5, failed: 0 },
  },
  {
    given: 'a blocked ready-for-human ticket, a blocked ticket with no standing approval and a blocked assigned ticket',
    seed: (store) => frontier(store, [ticket(2, { blocked: true, forHuman: true }), ticket(3, { blocked: true }), ticket(4, { blocked: true, forgeReady: true, assignees: [someone] })]),
    expected: { 2: 'neither', 3: 'neither', 4: 'neither' },
    counts: { needsAPerson: 0, withForge: 0, failed: 0 },
  },
  {
    given: 'the same ready-for-human ticket once its blocker has closed',
    seed: (store) => {
      frontier(store, [ticket(2, { blocked: true, forHuman: true })]);
      frontier(store, [ticket(2, { forHuman: true })]);
    },
    expected: { 2: 'needs-a-person' },
    counts: { needsAPerson: 1, withForge: 0, failed: 0 },
  },
  {
    given: 'assigned tickets with no open blocker, whether queued or not yet approved',
    seed: (store) => frontier(store, [ticket(2, { forgeReady: true, assignees: [someone] }), ticket(3, { assignees: [someone] })]),
    expected: { 2: 'needs-a-person', 3: 'needs-a-person' },
    counts: { needsAPerson: 2, withForge: 0, failed: 0 },
  },
  {
    given: 'a ticket in review and its pull request',
    seed: (store) => {
      opened(store, 2, 20);
      frontier(store, [ticket(2, { forgeReady: true })]);
    },
    expected: { 2: 'needs-a-person', 20: 'needs-a-person' },
    counts: { needsAPerson: 1, withForge: 0, failed: 0 },
  },
  {
    given: 'a pull request under revision and the two tickets it closes',
    seed: (store) => {
      opened(store, 2, 20);
      opened(store, 3, 30);
      revising(store, 20, [2, 3]);
      frontier(store, [ticket(2, { forgeReady: true }), ticket(3, { forgeReady: true })]);
    },
    expected: { 2: 'with-forge', 20: 'with-forge' },
    counts: { needsAPerson: 1, withForge: 1, failed: 0 },
  },
  {
    given: 'a held pull request',
    settings: { gradingRepositories: ['forge'], autoMergeRepositories: ['forge'] },
    seed: (store) => {
      live(store);
      watch(store, 11);
      willAutoMerge(store, 11);
      store.autoMerge.recordHold('forge', 11, true);
    },
    expected: { 11: 'needs-a-person' },
    counts: { needsAPerson: 1, withForge: 0, failed: 0 },
  },
  {
    given: 'a pull request with feedback forge will answer',
    settings: { feedbackRepositories: ['forge'] },
    seed: (store) => watch(store, [11, '2026-11-01T10:00:00.000Z']),
    expected: { 11: 'with-forge' },
    counts: { needsAPerson: 0, withForge: 1, failed: 0 },
  },
];

for (const { given, settings: overrides, seed, expected, counts } of CASES) {
  test(`given ${given}, when who acts is read, then each is ${[...new Set(Object.values(expected))].join(' or ')}`, () => {
    const store = Store.open(':memory:');
    seed(store);

    const whoActs = readWhoActs(store, { ...settings, ...overrides }, new Date(NOW));

    assert.deepEqual(Object.fromEntries(Object.keys(expected).map((number) => [number, whoActs.of('forge', Number(number))])), expected);
    assert.deepEqual(whoActs.counts, counts);
  });
}
