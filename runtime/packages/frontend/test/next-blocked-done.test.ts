import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { ClosedTicket, RefinementRequest, Ticket } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';

const NOW = '2026-11-01T10:45:00.000Z';

const issueUrl = (number: number, github = 'rameezk/forge'): string => `https://github.com/${github}/issues/${number}`;

const blocker = (number: number, github = 'rameezk/forge') => ({ github, number, url: issueUrl(number, github) });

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

const blocked = (number: number, overrides: Partial<Ticket> = {}): Ticket => ticket(number, { blocked: true, blockedBy: [blocker(1)], ...overrides });

const seed = (store: Store, { tickets = [], closed = [], requests = [], repository = 'forge' }: { tickets?: Ticket[]; closed?: ClosedTicket[]; requests?: RefinementRequest[]; repository?: string }): void =>
  store.frontier.replaceFrontier({ repository, github: `rameezk/${repository}`, polledAt: NOW, tickets, closed, requests });

const overviewOf = async (store: Store, options: Parameters<typeof appOver>[2] = {}): Promise<string> => {
  const response = await appOver(store, undefined, { clock: () => new Date(NOW), ...options }).request('/next');
  assert.equal(response.status, 200);
  return response.text();
};

const groupOf = (body: string, id: string): string => body.match(new RegExp(`<section id="${id}" data-group[\\s\\S]*?</section>`))?.[0] ?? '';

const rowsOf = (body: string, id: string): string[] => groupOf(body, id).match(/<article[^>]*\sdata-row[\s\S]*?<\/article>/g) ?? [];

const titleOf = (row: string): string => textOf(row.match(/<(a|span)[^>]*\sdata-row-title[\s\S]*?<\/\1>/)?.[0] ?? '');

const standingOf = (row: string): string => textOf(row.match(/<span[^>]*\sdata-standing[^>]*>[\s\S]*?<\/span>/)?.[0] ?? '');

const blockersOf = (row: string): string => (row.match(/<span[^>]*\sdata-blockers[^>]*>[\s\S]*?<\/span>/)?.[0] ?? '').replace(/<[^>]*>/g, '').replaceAll('&#39;', "'");

test('given a queued ticket with one open blocker, when the Overview is opened, then its row is under Blocked, names the blocker and says it is queued', async () => {
  const store = Store.open(':memory:');
  seed(store, { tickets: [blocked(2, { forgeReady: true })] });

  const [row, ...others] = rowsOf(await overviewOf(store), 'blocked');

  assert.equal(others.length, 0);
  assert.equal(titleOf(row!), 'Ticket 2');
  assert.equal(blockersOf(row!), 'blocked by #1');
  assert.match(row!, new RegExp(`<a href="${issueUrl(1)}"[^>]*>#1</a>`));
  assert.equal(standingOf(row!), 'queued');
});

test('given blocked tickets that are for a person, assigned or not handed off, when the Overview is opened, then each row says which', async () => {
  const store = Store.open(':memory:');
  const assignees = [{ login: 'someone', avatarUrl: 'https://avatars.githubusercontent.com/u/1' }];
  seed(store, { tickets: [blocked(2, { forHuman: true }), blocked(3, { forgeReady: true, assignees }), blocked(4)] });

  const rows = rowsOf(await overviewOf(store), 'blocked');

  assert.deepEqual(rows.map((row) => [titleOf(row), standingOf(row)]).sort(), [
    ['Ticket 2', 'ready for human'],
    ['Ticket 3', 'ready for human'],
    ['Ticket 4', 'not handed off'],
  ]);
});

test('given blockers in another repository and ones forge cannot read, when the Overview is opened, then the row names the repository and counts the unreadable', async () => {
  const store = Store.open(':memory:');
  seed(store, { tickets: [blocked(2, { blockedBy: [blocker(1), blocker(9, 'rameezk/ledger')], unreadableBlockers: 2 }), blocked(3, { blockedBy: [], unreadableBlockers: 1 })] });

  const rows = rowsOf(await overviewOf(store), 'blocked');

  assert.deepEqual(rows.map(blockersOf).sort(), ["blocked by #1, rameezk/ledger#9 and 2 tickets forge can't read", "blocked by 1 ticket forge can't read"]);
});

const closed = (number: number, closedAt: string, overrides: Partial<ClosedTicket> = {}): ClosedTicket => ({ number, title: `Closed ${number}`, url: issueUrl(number), parent: null, createdAt: '2026-09-28T10:00:00.000Z', closedAt, forHuman: false, ...overrides });

const landedByForge = (store: Store, number: number, outcome: 'merged' | 'auto-merged', repository = 'forge'): void => {
  const pullRequest = 100 + number;
  const start = store.workloads.startDispatch({ repository, number, url: issueUrl(number) }, `run-${repository}-${number}`, '2026-10-20T10:00:00.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: pullRequest, url: `https://github.com/rameezk/${repository}/pull/${pullRequest}` } }, '2026-10-20T11:00:00.000Z');
  store.workloads.recordPullRequest(start.started, { state: 'merged', settledAt: '2026-10-20T12:00:00.000Z', rework: 0 });
  store.workloads.recordWatchedPullRequests(repository, [
    { number: pullRequest, url: `https://github.com/rameezk/${repository}/pull/${pullRequest}`, closes: [number], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: 'head1', draft: false, defaultSha: 'main0' },
  ]);
  store.grades.recordRiskGrade({ repository, number: pullRequest, headSha: 'head1', fingerprint: 'typesafe/jev-1.13:abc', model: 'typesafe/jev-1.13', probabilities: { trivial: 0.1, low: 0.8, moderate: 0.05, high: 0.05 }, score: 0.2, confidence: 0.8, level: 'low', uncertain: false, costUsd: 0.25, gradedAt: '2026-10-20T11:30:00.000Z' });
  store.grades.settleRiskGrade({ repository, number: pullRequest, headSha: 'head1' }, outcome, '2026-10-20T12:00:00.000Z');
};

const mergedAsOf = (row: string): string => textOf(row.match(/<span[^>]*\sdata-merged[^>]*>[\s\S]*?<\/span>/)?.[0] ?? '');

const closedWhenOf = (row: string): string => textOf(row.match(/<span[^>]*\sdata-closed[^>]*>[\s\S]*?<\/span>\s*<\/div>/)?.[0] ?? '');

test('given a ticket closed yesterday by an auto-merged pull request and one closed nine days ago, when the Overview is opened, then only yesterday\'s is under Done, marked auto-merged, with its pull request and when it closed', async () => {
  const store = Store.open(':memory:');
  landedByForge(store, 2, 'auto-merged');
  landedByForge(store, 3, 'auto-merged');
  seed(store, { closed: [closed(2, '2026-10-31T09:15:00.000Z'), closed(3, '2026-10-23T09:15:00.000Z')] });

  const [row, ...others] = rowsOf(await overviewOf(store, { gradingRepositories: ['forge'] }), 'done');

  assert.equal(others.length, 0);
  assert.equal(titleOf(row!), 'Closed 2');
  assert.equal(mergedAsOf(row!), 'auto-merged');
  assert.match(row!, /<a href="https:\/\/github\.com\/rameezk\/forge\/pull\/102"[^>]*>PR #102<\/a>/);
  assert.equal(closedWhenOf(row!), '10-31 09:15');
});

test('given tickets closed across two repositories, when the Overview is opened, then Done lists them newest first and says which forge merged', async () => {
  const store = Store.open(':memory:');
  landedByForge(store, 2, 'merged');
  seed(store, { closed: [closed(2, '2026-10-30T09:00:00.000Z'), closed(3, '2026-11-01T08:05:00.000Z')] });
  seed(store, { repository: 'ledger', closed: [closed(4, '2026-10-31T09:00:00.000Z'), closed(5, '2026-10-25T23:00:00.000Z')] });

  const rows = rowsOf(await overviewOf(store), 'done');

  assert.deepEqual(rows.map((row) => [titleOf(row), mergedAsOf(row), closedWhenOf(row)]), [
    ['Closed 3', '', '08:05'],
    ['Closed 4', '', '10-31 09:00'],
    ['Closed 2', 'merged', '10-30 09:00'],
  ]);
});

const graded = (store: Store, number: number, level: 'high' | 'normal'): void =>
  store.urgency.recordGrade({
    repository: 'forge',
    number,
    version: 'v1',
    fingerprint: 'typesafe/jev-1.13:abc',
    model: 'typesafe/jev-1.13',
    probabilities: { critical: 0.02, high: 0.9, normal: 0.05, low: 0.03 },
    score: 2,
    confidence: 0.9,
    level,
    uncertain: false,
    costUsd: 0.25,
    gradedAt: '2026-10-20T11:30:00.000Z',
  });

const urgencyOf = (row: string): string => textOf(row.match(/<span[^>]*\sdata-urgency[^>]*>[\s\S]*?<\/span>/)?.[0] ?? '');

test('given a blocked ticket graded high and one graded plain normal, when the Overview is opened, then only the first row shows its urgency', async () => {
  const store = Store.open(':memory:');
  seed(store, { tickets: [blocked(2, { version: 'v1' }), blocked(3, { version: 'v1' })] });
  graded(store, 2, 'high');
  graded(store, 3, 'normal');

  const rows = rowsOf(await overviewOf(store), 'blocked');

  assert.deepEqual(rows.map((row) => [titleOf(row), urgencyOf(row)]).sort(), [
    ['Ticket 2', 'high'],
    ['Ticket 3', ''],
  ]);
});

const foldedOf = (body: string, id: string): string => groupOf(body, id).match(/<details[\s\S]*<\/details>/)?.[0] ?? '';

const summaryOf = (fold: string): string => textOf(fold.match(/<summary[\s\S]*?<\/summary>/)?.[0] ?? '');

for (const [count, summary] of [
  [6, ''],
  [7, 'Show all 7 Show fewer 1 more in Blocked'],
] as const) {
  test(`given ${count} blocked tickets, when the Overview is opened, then all are listed and those past six fold behind Show all`, async () => {
    const store = Store.open(':memory:');
    seed(store, { tickets: Array.from({ length: count }, (_, index) => blocked(index + 2)) });

    const body = await overviewOf(store);

    assert.equal(rowsOf(body, 'blocked').length, count);
    assert.equal(summaryOf(foldedOf(body, 'blocked')), summary);
    assert.equal(foldedOf(body, 'blocked').match(/<article/g)?.length ?? 0, count - 6);
  });
}

const groupsOf = (body: string): string[] => [...body.matchAll(/<section id="([^"]*)" data-group/g)].map((match) => match[1]!);

for (const [name, tickets, closedTickets, groups] of [
  ['a blocked and a landed ticket', [blocked(2)], [closed(3, '2026-10-31T09:00:00.000Z')], ['blocked', 'done']],
  ['only a landed ticket', [], [closed(3, '2026-10-31T09:00:00.000Z')], ['done']],
  ['only a blocked ticket', [blocked(2)], [], ['blocked']],
  ['neither', [], [], []],
] as const) {
  test(`given ${name}, when the Overview is opened, then the groups run Blocked then Done and an empty one is left out`, async () => {
    const store = Store.open(':memory:');
    seed(store, { tickets: [...tickets], closed: [...closedTickets] });

    assert.deepEqual(groupsOf(await overviewOf(store)), groups);
  });
}

test('given requests and tickets in every stage, when the Overview is opened, then the groups run In review, Failed, Ready for human, Ready for agent, To refine, the timeline, Blocked and Done', async () => {
  const store = Store.open(':memory:');
  const dispatch = (number: number): number => {
    const start = store.workloads.startDispatch({ repository: 'forge', number, url: issueUrl(number) }, `run-${number}`, '2026-11-01T10:00:00.000Z', Number.POSITIVE_INFINITY, null);
    assert.ok('started' in start);
    return start.started;
  };
  store.workloads.endDispatch(dispatch(4), { state: 'failed', reason: 'errored', detail: null }, '2026-11-01T10:30:00.000Z');
  store.workloads.recordWatchedPullRequests('forge', [
    { number: 105, url: 'https://github.com/rameezk/forge/pull/105', closes: [], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: 'head1', draft: false, defaultSha: 'main0' },
  ]);
  seed(store, {
    tickets: [blocked(2), ticket(4, { forgeReady: true }), ticket(5, { forHuman: true }), ticket(6)],
    closed: [closed(3, '2026-10-31T09:00:00.000Z')],
    requests: [{ number: 7, title: 'Request 7', url: issueUrl(7), createdAt: '2026-09-28T10:00:00.000Z' }],
  });

  assert.deepEqual(groupsOf(await overviewOf(store)), ['in-review', 'failed', 'ready-for-human', 'ready-for-agent', 'to-refine', 'with-forge', 'blocked', 'done']);
});
