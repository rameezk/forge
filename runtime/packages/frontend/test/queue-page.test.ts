import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store, type Mergeable, type Ticket, type UrgencyLevel } from '@forge/shared';
import type { AppOptions } from '../src/index.ts';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';

const NOW = new Date('2026-09-29T12:00:00.000Z');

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

const poll = (store: Store, repository: string, tickets: Ticket[], failures: string[] = []): void => {
  const github = `rameezk/${repository}`;
  store.frontier.replaceFrontier({ repository, github, polledAt: NOW.toISOString(), tickets, closed: [], requests: [] });
  store.frontier.recordBranchRules({ repository, github, failures });
};

const grade = (store: Store, repository: string, number: number, level: UrgencyLevel, uncertain = false): void => {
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
    uncertain,
    costUsd: 0,
    gradedAt: NOW.toISOString(),
  });
};

const pullUrl = (repository: string, number: number): string => `https://github.com/rameezk/${repository}/pull/${number}`;

const watch = (
  store: Store,
  repository: string,
  pulls: { number: number; closes?: number[]; mergeable?: Mergeable; feedbackAt?: string }[],
): void => {
  store.workloads.recordWatchedPullRequests(
    repository,
    pulls.map(({ number, closes = [], mergeable = 'MERGEABLE', feedbackAt = null }) => ({
      number,
      url: pullUrl(repository, number),
      closes,
      newestFeedbackAt: feedbackAt,
      mergeable,
      headSha: 'head',
      defaultSha: 'default',
      draft: false,
    })),
  );
};

const EVERY_WORKER: Partial<AppOptions> = {
  ticketRepositories: ['forge', 'dotfiles', 'notes'],
  feedbackRepositories: ['forge', 'dotfiles', 'notes'],
  conflictRepositories: ['forge', 'dotfiles', 'notes'],
  quietPeriodSeconds: 600,
  dispatchOrder: 'urgency',
  clock: () => NOW,
};

const queuePage = async (store: Store, options: Partial<AppOptions> = {}): Promise<string> => {
  const res = await appOver(store, undefined, { ...EVERY_WORKER, ...options }).request('/queue');
  assert.equal(res.status, 200);
  return res.text();
};

const entries = (body: string): string[] => body.match(/<li[^>]*\sdata-queue-entry[\s\S]*?<\/li>/g) ?? [];

const read = (entry: string) => ({
  position: textOf(entry.match(/<span data-queue-position[^>]*>[\s\S]*?<\/span>/)?.[0] ?? ''),
  kind: textOf(entry.match(/<span data-queue-kind[^>]*>[\s\S]*?<\/span>/)?.[0] ?? ''),
  link: entry.match(/<a href="([^"]*)"/)?.[1] ?? null,
  title: textOf(entry.match(/<p data-queue-title[^>]*>[\s\S]*?<\/p>/)?.[0] ?? '') || null,
  urgency: entry.match(/data-urgency="([^"]*)"/)?.[1] ?? null,
});

test('given a running dispatch, a due conflict resolution, a due revision and queued tickets in several repositories, when the Queue page is opened, then the dispatch is marked Now and the rest are numbered in start order with their kind, title, link and urgency grade', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3), ticket(4)]);
  poll(store, 'dotfiles', [ticket(5), ticket(6, { assignees: [{ login: 'rameezk', avatarUrl: '' }] })]);
  grade(store, 'forge', 1, 'normal');
  grade(store, 'forge', 2, 'low');
  grade(store, 'dotfiles', 5, 'critical');
  watch(store, 'forge', [{ number: 50, closes: [3], feedbackAt: '2026-09-29T11:00:00.000Z' }]);
  watch(store, 'dotfiles', [{ number: 60, closes: [5], mergeable: 'CONFLICTING' }]);
  store.workloads.startDispatch({ repository: 'forge', number: 4, url: ticket(4).url }, 'run-4', NOW.toISOString(), 10, null);

  const body = await queuePage(store);

  assert.match(body, /<h1[^>]*>Queue<\/h1>/);
  assert.match(body, /<a href="\/queue" aria-current="page"/);
  assert.deepEqual(entries(body).map(read), [
    { position: 'Now', kind: 'dispatch', link: ticket(4).url, title: 'Ticket 4', urgency: null },
    { position: '1', kind: 'conflict resolution', link: pullUrl('dotfiles', 60), title: 'Ticket 5', urgency: null },
    { position: '2', kind: 'revision', link: pullUrl('forge', 50), title: 'Ticket 3', urgency: null },
    { position: '3', kind: 'dispatch', link: ticket(5).url, title: 'Ticket 5', urgency: 'critical' },
    { position: '4', kind: 'dispatch', link: ticket(1).url, title: 'Ticket 1', urgency: 'normal' },
    { position: '5', kind: 'dispatch', link: ticket(3).url, title: 'Ticket 3', urgency: null },
    { position: '6', kind: 'dispatch', link: ticket(2).url, title: 'Ticket 2', urgency: 'low' },
  ]);
  assert.doesNotMatch(body, /Nothing to start/);
});

test('given a due revision on a pull request that closes no ticket forge knows, when the Queue page is opened, then its entry shows the pull request number and no title', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', []);
  watch(store, 'forge', [{ number: 50, closes: [99], feedbackAt: '2026-09-29T11:00:00.000Z' }]);

  const [entry] = entries(await queuePage(store));

  assert.match(textOf(entry!), /#50/);
  assert.deepEqual(read(entry!), { position: '1', kind: 'revision', link: pullUrl('forge', 50), title: null, urgency: null });
});

const held = (body: string): string => body.match(/<section[^>]*\sdata-queue-held[\s\S]*?<\/section>/)?.[0] ?? '';

const heldEntries = (body: string) =>
  entries(held(body)).map((entry) => ({
    ...read(entry),
    reasons: [...entry.matchAll(/<p data-queue-hold[^>]*>[\s\S]*?<\/p>/g)].map(([reason]) => textOf(reason).replaceAll('&#39;', "'")),
  }));

const failPoll = (store: Store, repository: string): void => {
  store.frontier.recordFrontierError({ repository, github: `rameezk/${repository}`, message: 'boom', failedAt: NOW.toISOString() });
};

const BRANCH_RULES = "Its repository's default branch rules are not passing";

test('given a repository whose default branch rules are not passing, with a due revision and a queued ticket, when the Queue page is opened, then both are in Held with that reason and neither has a number', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)], ['GitHub Actions can approve pull requests']);
  watch(store, 'forge', [{ number: 50, feedbackAt: '2026-09-29T11:00:00.000Z' }]);
  poll(store, 'dotfiles', [ticket(2)]);

  const body = await queuePage(store);

  assert.deepEqual(entries(body.replace(held(body), '')).map((entry) => read(entry).position), ['1']);
  assert.match(held(body), /<h2[^>]*>Held<\/h2>/);
  assert.ok(body.indexOf('data-queue-held') > body.indexOf(ticket(2).url));
  assert.deepEqual(heldEntries(body), [
    { position: '', kind: 'revision', link: pullUrl('forge', 50), title: null, urgency: null, reasons: [BRANCH_RULES] },
    { position: '', kind: 'dispatch', link: ticket(1).url, title: 'Ticket 1', urgency: null, reasons: [BRANCH_RULES] },
  ]);
});

test('given blocked tickets and only work in stopped repositories, when the Queue page is opened, then the blocked are left out, the stopped are Held and it says there is nothing to start', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { blocked: true })]);
  poll(store, 'notes', [ticket(3)]);
  failPoll(store, 'notes');

  const body = await queuePage(store);

  assert.deepEqual(heldEntries(body).map(({ link, reasons }) => [link, reasons]), [
    [ticket(3).url, ["Its repository's last poll failed"]],
  ]);
  assert.equal(entries(body).length, 1);
  assert.match(body, /Nothing to start/);
});

test('given a queued ticket in a repository with no worker for tickets, when the Queue page is opened, then it is in Held and says so', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);

  const body = await queuePage(store, { ticketRepositories: [] });

  assert.deepEqual(heldEntries(body).map(({ link, position, reasons }) => [link, position, reasons]), [
    [ticket(1).url, '', ['Its repository has no worker for tickets']],
  ]);
});

test('given a ticket in Held, when its repository is fixed at the next sync, then it is numbered and no Held group is shown', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)], ['GitHub Actions can approve pull requests']);
  assert.equal(heldEntries(await queuePage(store)).length, 1);

  poll(store, 'forge', [ticket(1)]);
  const body = await queuePage(store);

  assert.deepEqual(entries(body).map((entry) => read(entry).position), ['1']);
  assert.doesNotMatch(body, /data-queue-held|>Held</);
});

test('given an open Queue page and feedback still inside its quiet period, when the quiet period elapses with nothing written to the store, then the page is told to reload', async (t) => {
  const store = Store.open(':memory:');
  poll(store, 'forge', []);
  watch(store, 'forge', [{ number: 50, feedbackAt: '2026-09-29T11:55:00.000Z' }]);
  let now = NOW;
  const app = appOver(store, undefined, { ...EVERY_WORKER, clock: () => now, checkIntervalMs: 5 });
  const version = (await (await app.request('/queue')).text()).match(/data-version="([^"]*)"/)![1]!;

  const res = await app.request(`/events?page=${encodeURIComponent('/queue')}&version=${encodeURIComponent(version.replaceAll('&quot;', '"'))}`);
  const reader = res.body!.getReader();
  t.after(() => reader.cancel());
  const event = reader.read();
  assert.equal(await Promise.race([event, sleep(100, 'quiet')]), 'quiet');
  now = new Date('2026-09-29T12:06:00.000Z');

  const received = await Promise.race([event, sleep(2000, 'silent')]);
  assert.notEqual(received, 'silent');
  assert.match(new TextDecoder().decode((received as { value: Uint8Array }).value), /event: change/);
});

test('given a prioritised repository with no workers whose queued ticket is blocked by another ticket, when the Queue page is opened, then the blocker is ranked at that priority as the dispatch pass would rank it', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2)]);
  poll(store, 'vault', [ticket(3, { blocked: true, blockedBy: [{ github: 'rameezk/forge', number: 2, url: ticket(2).url }] })]);

  const body = await queuePage(store, { repositoryPriorities: { vault: 5 } });

  assert.deepEqual(entries(body).map((entry) => read(entry).link), [ticket(2).url, ticket(1).url]);
});

const reasons = (body: string) =>
  entries(body).map((entry) => [read(entry).link, textOf(entry.match(/<p data-queue-reason[^>]*>[\s\S]*?<\/p>/)?.[0] ?? '')]);

test('given a due conflict resolution, a due revision and a critical ticket, when the Queue page is opened, then each pull request line says it goes ahead of what follows', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  grade(store, 'forge', 1, 'critical');
  watch(store, 'forge', [
    { number: 50, feedbackAt: '2026-09-29T11:00:00.000Z' },
    { number: 60, mergeable: 'CONFLICTING' },
  ]);

  assert.deepEqual(reasons(await queuePage(store)).slice(0, 2), [
    [pullUrl('forge', 60), 'Conflicts go ahead of feedback and tickets'],
    [pullUrl('forge', 50), 'Feedback goes ahead of tickets'],
  ]);
});

test('given a queued ticket graded high with an uncertain grade, when the Queue page is opened, then its line says the grade was high but uncertain so it is ordered as normal', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  grade(store, 'forge', 1, 'high', true);

  const body = await queuePage(store);

  assert.deepEqual(reasons(body), [[ticket(1).url, 'Urgency graded high but uncertain, so ordered as normal; open 1 day']]);
  assert.equal(textOf(body).match(/ordered as normal/g)?.length, 1);
});

const blockedBy = (number: number): Partial<Ticket> => ({
  blocked: true,
  blockedBy: [{ github: 'rameezk/forge', number, url: ticket(number).url }],
});

test('given a normal ticket that blocks a queued ticket of high urgency, when the Queue page is opened, then it is placed among the high ones and its line names the ticket that raised it', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3), ticket(4, blockedBy(3))]);
  grade(store, 'forge', 1, 'normal');
  grade(store, 'forge', 2, 'high');
  grade(store, 'forge', 3, 'normal');
  grade(store, 'forge', 4, 'high');

  assert.deepEqual(reasons(await queuePage(store)), [
    [ticket(2).url, 'High urgency; open 1 day'],
    [ticket(3).url, 'Raised to high urgency by forge#4, which it blocks; open 1 day'],
    [ticket(1).url, 'Normal urgency; open 1 day'],
  ]);
});

test('given the operator orders tickets oldest first, when the Queue page is opened, then each ticket line gives its age as the reason and none mentions urgency', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { createdAt: '2026-09-26T10:00:00Z' }), ticket(2), ticket(3, blockedBy(2))]);
  grade(store, 'forge', 1, 'low', true);
  grade(store, 'forge', 3, 'critical');

  const body = await queuePage(store, { dispatchOrder: 'oldest', repositoryPriorities: { forge: 2 } });

  assert.deepEqual(reasons(body), [
    [ticket(1).url, 'Oldest first; open 3 days'],
    [ticket(2).url, 'Oldest first; open 1 day'],
  ]);
  assert.doesNotMatch(textOf(body), /ordered as normal/);
});

const leaveOpenPullRequest = (store: Store, number: number): void => {
  const at = NOW.toISOString();
  const start = store.workloads.startDispatch({ repository: 'forge', number, url: ticket(number).url }, `run-${number}`, at, 10, null);
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: number + 100, url: pullUrl('forge', number + 100) } }, at);
};

const rowsAndLimit = (body: string): string[] =>
  (body.match(/<li[^>]*\sdata-queue-(?:entry|review-limit)[\s\S]*?<\/li>/g) ?? []).map((row) =>
    row.includes('data-queue-review-limit') ? textOf(row) : `${read(row).position} ${read(row).link}`,
  );

const LIMIT_LINE = 'Review limit: tickets below wait until a pull request merges or closes';

test('given room for two more dispatches and four queued tickets, when the Queue page is opened, then all four are numbered and the review limit line is between the second and the third', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3), ticket(4)]);
  leaveOpenPullRequest(store, 7);

  assert.deepEqual(rowsAndLimit(await queuePage(store, { maxOpenPullRequests: 3 })), [
    `1 ${ticket(1).url}`,
    `2 ${ticket(2).url}`,
    LIMIT_LINE,
    `3 ${ticket(3).url}`,
    `4 ${ticket(4).url}`,
  ]);
});

test('given the review limit is reached, a revision due and two queued tickets, when the Queue page is opened, then the line is after the revision and before the first ticket', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2)]);
  watch(store, 'forge', [{ number: 50, feedbackAt: '2026-09-29T11:00:00.000Z' }]);
  leaveOpenPullRequest(store, 7);

  assert.deepEqual(rowsAndLimit(await queuePage(store, { maxOpenPullRequests: 1 })), [
    `1 ${pullUrl('forge', 50)}`,
    LIMIT_LINE,
    `2 ${ticket(1).url}`,
    `3 ${ticket(2).url}`,
  ]);
});

test('given a disabled review limit, or room for every queued ticket, when the Queue page is opened, then there is no line', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2)]);
  leaveOpenPullRequest(store, 7);

  for (const maxOpenPullRequests of [null, 3]) {
    assert.deepEqual(rowsAndLimit(await queuePage(store, { maxOpenPullRequests })), [`1 ${ticket(1).url}`, `2 ${ticket(2).url}`]);
  }
});

const waitsOn = (...blockers: [string, number][]): Partial<Ticket> => ({
  blocked: true,
  blockedBy: blockers.map(([repository, number]) => ({ github: `rameezk/${repository}`, number, url: `https://github.com/rameezk/${repository}/issues/${number}` })),
});

const chainsOf = (body: string) =>
  body
    .split(/(?=<li[^>]*\sdata-queue-entry)/)
    .slice(1)
    .map((entry) => {
      const fold = entry.match(/<details[^>]*\sdata-queue-fold[\s\S]*?<\/details>/)?.[0] ?? '';
      const tokens = fold.match(/<ul|<\/ul>|<p data-queue-node[\s\S]*?<\/p>/g) ?? [];
      return [
        read(entry).position,
        textOf(fold.match(/<summary[\s\S]*?<\/summary>/)?.[0] ?? ''),
        tokens.map((token) => (token === '<ul' ? '(' : token === '</ul>' ? ')' : textOf(token))).join(' '),
      ];
    });

test('given a running ticket that blocks a queued ticket which blocks another, when the Queue page is opened, then both are shown in turn behind the running ticket without numbers', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(['forge', 1])), ticket(3, waitsOn(['forge', 2]))]);
  store.workloads.startDispatch({ repository: 'forge', number: 1, url: ticket(1).url }, 'run-1', NOW.toISOString(), 10, null);

  const body = await queuePage(store);

  assert.deepEqual(chainsOf(body), [['Now', 'Unblocks 2', '( #2 Ticket 2 ( #3 Ticket 3 ) )']]);
  assert.match(body, new RegExp(`<a href="${ticket(3).url}"`));
});

test('given a queued ticket blocked by two numbered tickets in different repositories and one forge cannot read, when the Queue page is opened, then it is behind both, each time naming the others as also needed', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  poll(store, 'dotfiles', [ticket(3), ticket(4, { ...waitsOn(['forge', 1], ['dotfiles', 3]), unreadableBlockers: 1 })]);

  assert.deepEqual(chainsOf(await queuePage(store)), [
    ['1', 'Unblocks 1', '( dotfiles #4 Ticket 4 also needs dotfiles#3 and 1 ticket forge cannot read )'],
    ['2', 'Unblocks 1', '( #4 Ticket 4 also needs forge#1 and 1 ticket forge cannot read )'],
    ['', 'Unblocks 1', '( dotfiles #4 Ticket 4 also needs forge#1, dotfiles#3 )'],
  ]);
});

test('given two queued tickets that block each other behind a numbered ticket, when the Queue page is opened, then it loads and each chain ends, counting each ticket once', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(['forge', 1], ['forge', 3])), ticket(3, waitsOn(['forge', 1], ['forge', 2])), ticket(4)]);

  assert.deepEqual(chainsOf(await queuePage(store)), [
    ['1', 'Unblocks 2', '( #2 Ticket 2 also needs #3 ( #3 Ticket 3 also needs #1 ) #3 Ticket 3 also needs #2 )'],
    ['2', '', ''],
  ]);
});

test('given a ticket reached through two blockers in one chain, when the Queue page is opened, then its later appearance says what it unblocks is listed above', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(['forge', 1])), ticket(3, waitsOn(['forge', 1])), ticket(4, waitsOn(['forge', 2], ['forge', 3])), ticket(5, waitsOn(['forge', 4]))]);

  assert.deepEqual(chainsOf(await queuePage(store)), [
    ['1', 'Unblocks 4', '( #2 Ticket 2 ( #4 Ticket 4 also needs #3 ( #5 Ticket 5 ) ) #3 Ticket 3 ( #4 Ticket 4 also needs #2 (what it unblocks is listed above) ) )'],
  ]);
});

test('given a ticket in Held that a queued ticket waits on, when the Queue page is opened, then the chain is shown with the held entry', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(['forge', 1]))]);
  failPoll(store, 'forge');

  const body = await queuePage(store);

  assert.deepEqual(chainsOf(held(body)), [['', 'Unblocks 1', '( #2 Ticket 2 )']]);
});

const blockerGroups = (body: string) =>
  (body.match(/<section data-queue-blockers=[\s\S]*?<\/section>/g) ?? []).map((section) => ({
    title: textOf(section.match(/<h2[^>]*>[\s\S]*?<\/h2>/)![0]),
    rows: entries(section).map((row) => ({
      link: textOf(row.match(/<p data-queue-blocker[^>]*>[\s\S]*?<\/p>/)![0]),
      title: textOf(row.match(/<p data-queue-title[^>]*>[\s\S]*?<\/p>/)?.[0] ?? '') || null,
      clears: textOf(row.match(/<p data-queue-clears[^>]*>[\s\S]*?<\/p>/)![0]),
      holds: [...row.matchAll(/<p data-queue-node[^>]*>[\s\S]*?<\/p>/g)].map(([node]) => textOf(node)).filter((node, index, all) => all.indexOf(node) === index),
    })),
  }));

test('given queued tickets blocked by a ticket in review, a failed one, an assigned one, one not handed off and one forge cannot read, when the Queue page is opened, then each blocker is in its own group in order with the ticket it holds up behind it', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [
    ticket(1, { forgeReady: false }),
    ticket(2, { assignees: [{ login: 'octocat', avatarUrl: '' }] }),
    ticket(3, { forgeReady: false }),
    ticket(4, { forgeReady: false }),
    ticket(11, waitsOn(['forge', 1])),
    ticket(12, waitsOn(['forge', 2])),
    ticket(13, waitsOn(['forge', 3])),
    ticket(14, waitsOn(['forge', 4])),
    ticket(15, { blocked: true, unreadableBlockers: 1 }),
  ]);
  const start = (number: number): number => {
    const started = store.workloads.startDispatch({ repository: 'forge', number, url: ticket(number).url }, `run-${number}`, NOW.toISOString(), 10, null);
    assert.ok('started' in started);
    return started.started;
  };
  store.workloads.endDispatch(start(3), { state: 'failed', reason: 'errored', detail: 'boom' }, NOW.toISOString());
  store.workloads.endDispatch(start(4), { state: 'done', pullRequest: { number: 40, url: pullUrl('forge', 40) } }, NOW.toISOString());

  const body = await queuePage(store);

  assert.deepEqual(blockerGroups(body), [
    { title: 'In review', rows: [{ link: 'forge #4', title: 'Ticket 4', clears: 'Clears when its pull request is merged', holds: ['#14 Ticket 14'] }] },
    { title: 'Failed', rows: [{ link: 'forge #3', title: 'Ticket 3', clears: 'Apply forge:ready to it to retry', holds: ['#13 Ticket 13'] }] },
    { title: 'Waiting on a person', rows: [{ link: 'forge #2', title: 'Ticket 2', clears: 'Assigned to octocat; clears when it is closed or unassigned and handed off', holds: ['#12 Ticket 12'] }] },
    { title: 'Not handed off', rows: [{ link: 'forge #1', title: 'Ticket 1', clears: 'Apply forge:ready to hand it off', holds: ['#11 Ticket 11'] }] },
    { title: 'Outside forge', rows: [{ link: '1 ticket forge cannot read', title: null, clears: 'Forge cannot read its repository; clears when it is closed', holds: ['forge #15 Ticket 15'] }] },
  ]);
});

test('given the only blocker outside the queue is a ready-for-human ticket, when the Queue page is opened, then Waiting on a person is the only blocker group, after the held group', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { forHuman: true, forgeReady: false }), ticket(2, waitsOn(['forge', 1]))]);
  poll(store, 'dotfiles', [ticket(3)], ['no required checks']);

  const body = await queuePage(store);

  assert.deepEqual(blockerGroups(body).map(({ title }) => title), ['Waiting on a person']);
  assert.ok(body.indexOf('data-queue-held') < body.indexOf('data-queue-blockers'));
  assert.match(body, /Nothing to start\./);
});

test('given a queued ticket blocked by a numbered ticket and by one not handed off, when the Queue page is opened, then it is behind both, each time naming the other as also needed', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, { forgeReady: false }), ticket(3, waitsOn(['forge', 1], ['forge', 2]))]);

  const body = await queuePage(store);

  assert.match(entries(body)[0]!, /also needs #2/);
  assert.deepEqual(blockerGroups(body).map(({ title, rows }) => [title, rows.map(({ holds }) => holds)]), [
    ['Not handed off', [['#3 Ticket 3 also needs #1']]],
  ]);
});

test('given a blocker in a repository forge does not manage, when the Queue page is opened, then it is under Outside forge, named by its repository and linked', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, waitsOn(['elsewhere', 9]))]);

  const body = await queuePage(store);

  assert.deepEqual(blockerGroups(body).map(({ title, rows }) => [title, rows.map(({ link }) => link)]), [
    ['Outside forge', ['rameezk/elsewhere #9']],
  ]);
  assert.match(body, /href="https:\/\/github\.com\/rameezk\/elsewhere\/issues\/9"/);
});
