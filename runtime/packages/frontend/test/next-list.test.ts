import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawSample, Store } from '@forge/shared';
import type { Ticket } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';

const NOW = '2026-11-01T10:45:00.000Z';

const issueUrl = (number: number): string => `https://github.com/rameezk/forge/issues/${number}`;
const pullUrl = (number: number): string => `https://github.com/rameezk/forge/pull/${number}`;

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: issueUrl(number),
  parent: null,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...overrides,
});

const frontier = (store: Store, tickets: Ticket[]): void =>
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-11-01T10:00:00.000Z', tickets, closed: [], requests: [] });

const dispatched = (store: Store, number: number): number => {
  const start = store.workloads.startDispatch({ repository: 'forge', number, url: issueUrl(number) }, `run-${number}`, '2026-11-01T10:00:00.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  return start.started;
};

const opened = (store: Store, number: number, pullRequest: number): void =>
  store.workloads.endDispatch(dispatched(store, number), { state: 'done', pullRequest: { number: pullRequest, url: pullUrl(pullRequest) } }, '2026-11-01T10:30:00.000Z');

const grade = (store: Store, number: number, headSha: string, overrides: Partial<Parameters<Store['grades']['recordRiskGrade']>[0]> = {}): void =>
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
    ...overrides,
  });

const AUTO_MERGE = { gradingRepositories: ['forge'], autoMergeRepositories: ['forge'] };

const willAutoMerge = (store: Store, number: number): void => {
  for (let index = 0; index < 20; index += 1) {
    grade(store, 900 + index, `old-${index}`);
    store.grades.settleRiskGrade({ repository: 'forge', number: 900 + index, headSha: `old-${index}` }, 'merged', '2026-10-01T10:00:00.000Z');
  }
  store.workloads.recordWatchedPullRequests('forge', [
    { number, url: pullUrl(number), closes: [], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: `head-${number}`, draft: false, defaultSha: 'main0' },
  ]);
  grade(store, number, `head-${number}`);
  store.autoMerge.recordAutoMergeVerdict('forge', number, `head-${number}`, { verdict: { kind: 'waits', gates: [{ key: 'checks-pending', detail: '1 check pending' }] }, conclusion: 'neutral', checkRunId: number });
};

const overviewOf = async (store: Store, options: Parameters<typeof appOver>[2] = {}): Promise<string> => {
  const response = await appOver(store, undefined, { clock: () => new Date(NOW), ...options }).request('/next');
  assert.equal(response.status, 200);
  return response.text();
};

const groupIn = (body: string, group: string): string => body.match(new RegExp(`<section id="${group}"[^>]*\\sdata-group[\\s\\S]*?</section>`))?.[0] ?? '';

const rowsIn = (body: string, group: string): string[] => groupIn(body, group).match(/<article[^>]*\sdata-row[\s\S]*?<\/article>/g) ?? [];

const reviewButtonIn = (row: string): [string, string] | null => {
  const button = /<a href="([^"]*)"[^>]*\sdata-review-button[^>]*>([\s\S]*?)<\/a>/.exec(row);
  return button === null ? null : [button[1]!, textOf(button[2]!)];
};

test('given a pull request in review that forge will not merge by itself, when the Overview is opened, then its row is under In review with a button that opens it on GitHub', async () => {
  const store = Store.open(':memory:');
  opened(store, 2, 20);
  frontier(store, [ticket(2)]);

  const rows = rowsIn(await overviewOf(store), 'in-review');

  assert.equal(rows.length, 1);
  assert.deepEqual(reviewButtonIn(rows[0]!), [pullUrl(20), 'Review PR #20']);
});

const turnIn = (row: string): [string, string] | null => {
  const chip = /<span[^>]*\sdata-turn="([^"]*)"[^>]*>([^<]*)</.exec(row);
  return chip === null ? null : [chip[1]!, textOf(chip[2]!)];
};

test('given a pull request in review that forge will auto-merge, when the Overview is opened, then its row says forge will merge it and has no review button', async () => {
  const store = Store.open(':memory:');
  opened(store, 2, 20);
  willAutoMerge(store, 20);
  frontier(store, [ticket(2)]);

  const rows = rowsIn(await overviewOf(store, AUTO_MERGE), 'in-review');

  assert.equal(rows.length, 1);
  assert.deepEqual(turnIn(rows[0]!), ['will-auto-merge', 'forge will merge it']);
  assert.equal(reviewButtonIn(rows[0]!), null);
});

const ended = (store: Store, number: number, reason: 'exceeded' | 'errored', detail: string | null): void =>
  store.workloads.endDispatch(dispatched(store, number), { state: 'failed', reason, detail }, '2026-11-01T10:30:00.000Z');

const openRunIn = (row: string): [string, string] | null => {
  const button = /<a href="([^"]*)"[^>]*\sdata-open-run[^>]*>([\s\S]*?)<\/a>/.exec(row);
  return button === null ? null : [button[1]!, textOf(button[2]!)];
};

const reasonIn = (row: string): string => textOf(/<p[^>]*\sdata-failure-reason[^>]*>[\s\S]*?<\/p>/.exec(row)?.[0] ?? '');

test('given a ticket whose last run timed out, when the Overview is opened, then its row is under Failed with the reason and a way to its run, and the failed figure jumps there', async () => {
  const store = Store.open(':memory:');
  store.runs.insertRun(runRecord({ id: 'run-3', status: 'exceeded', exceededLimit: 'timeout' }));
  ended(store, 3, 'exceeded', 'its 2h timeout');
  frontier(store, [ticket(3)]);

  const body = await overviewOf(store);
  const rows = rowsIn(body, 'failed');

  assert.equal(rows.length, 1);
  assert.equal(reasonIn(rows[0]!), 'Exceeded its 2h timeout');
  assert.deepEqual(openRunIn(rows[0]!), ['/next/runs/run-3', 'Open run']);
  assert.equal(reviewButtonIn(rows[0]!), null);
  assert.match(body, /<a href="#failed"[^>]*\sdata-figure/);
});

test('given no ticket in the Failed stage, when the Overview is opened, then there is no Failed group', async () => {
  const store = Store.open(':memory:');
  opened(store, 2, 20);
  frontier(store, [ticket(2)]);

  const body = await overviewOf(store);

  assert.notEqual(groupIn(body, 'in-review'), '');
  assert.equal(groupIn(body, 'failed'), '');
});

const headOf = (body: string, group: string): string => textOf(/<header[^>]*>[\s\S]*?<\/header>/.exec(groupIn(body, group))?.[0] ?? '');

test('given rows in both groups, when the Overview is opened, then each group is headed by its name and count inside what the strip calls needs you, In review first', async () => {
  const store = Store.open(':memory:');
  opened(store, 2, 20);
  opened(store, 4, 40);
  willAutoMerge(store, 40);
  store.autoMerge.recordHold('forge', 20, true);
  ended(store, 3, 'errored', null);
  frontier(store, [ticket(2), ticket(3), ticket(4)]);

  const body = await overviewOf(store, AUTO_MERGE);

  assert.match(body, /<section id="needs-you"[^>]*>\s*<section id="in-review"[\s\S]*<section id="failed"/);
  assert.match(headOf(body, 'in-review'), /^In review 2 Pull requests open · 1 for you to review, 1 with forge$/);
  assert.match(headOf(body, 'failed'), /^Failed 1 /);
});

test('given nothing in review or failed, when the Overview is opened, then there is no Needs you list', async () => {
  const store = Store.open(':memory:');
  frontier(store, [ticket(2)]);

  assert.doesNotMatch(await overviewOf(store), /id="(?:needs-you|in-review|failed)"/);
});

const SPEC = { number: 80, title: 'Routes that work offline', url: issueUrl(80) };

const headingIn = (row: string): [string, string] => {
  const title = /<(?:a|span)[^>]*\sdata-row-title[^>]*>([^<]*)</.exec(row);
  const meta = /<div[^>]*\sdata-row-meta[^>]*>([\s\S]*?)<\/div>/.exec(row);
  return [textOf(title?.[1] ?? ''), textOf(meta?.[1] ?? '')];
};

test('given rows of a ticket with a spec, when the Overview is opened, then each leads with its title, then the repository, the number and the spec', async () => {
  const store = Store.open(':memory:');
  opened(store, 2, 20);
  ended(store, 3, 'errored', null);
  frontier(store, [ticket(2, { parent: SPEC }), ticket(3, { parent: SPEC })]);

  const body = await overviewOf(store);
  const [inReview, failed] = [rowsIn(body, 'in-review')[0]!, rowsIn(body, 'failed')[0]!];

  assert.deepEqual(headingIn(inReview), ['Ticket 2', 'forge #2 spec #80 PR #20']);
  assert.deepEqual(headingIn(failed), ['Ticket 3', 'forge #3 spec #80']);
  assert.ok(inReview.indexOf('data-row-title') < inReview.indexOf('data-row-meta'));
  assert.match(failed, new RegExp(`href="${issueUrl(3)}"[^>]*data-row-title`));
  assert.match(failed, new RegExp(`href="${SPEC.url}"[^>]*title="#80 ${SPEC.title}"`));
});

const chipsIn = (row: string, attribute: 'data-risk' | 'data-urgency'): [string, string][] =>
  [...row.matchAll(new RegExp(`<span[^>]*\\s${attribute}="([^"]*)"[^>]*>([^<]*)<`, 'g'))].map((match) => [match[1]!, textOf(match[2]!)]);

for (const [given, level, uncertain, chip, alternative] of [
  ['a certain grade', 'low', false, ['low', 'low risk 90%'], false],
  ['an uncertain grade', 'high', true, ['high', 'high risk 90%'], true],
] as const) {
  test(`given a pull request with ${given}, when the Overview is opened, then its In review row shows the risk grade`, async () => {
    const store = Store.open(':memory:');
    opened(store, 2, 20);
    store.workloads.recordWatchedPullRequests('forge', [
      { number: 20, url: pullUrl(20), closes: [2], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: 'head-20', draft: false, defaultSha: 'main0' },
    ]);
    grade(store, 20, 'head-20', { level, uncertain });
    frontier(store, [ticket(2)]);

    const row = rowsIn(await overviewOf(store, { gradingRepositories: ['forge'] }), 'in-review')[0]!;

    assert.deepEqual(chipsIn(row, 'data-risk'), [chip]);
    assert.equal(textOf(row).includes('or low'), alternative);
  });
}

for (const [given, level, uncertain, chips] of [
  ['a certain normal grade', 'normal', false, []],
  ['a certain high grade', 'high', false, [['high', 'high']]],
  ['an uncertain normal grade', 'normal', true, [['normal', 'normal, uncertain']]],
] as const) {
  test(`given tickets with ${given}, when the Overview is opened, then ${chips.length === 0 ? 'no row shows urgency' : 'each row shows its urgency'}`, async () => {
    const store = Store.open(':memory:');
    ended(store, 3, 'errored', null);
    frontier(store, [ticket(3, { version: 'v3' })]);
    store.urgency.recordGrade({
      repository: 'forge',
      number: 3,
      version: 'v3',
      fingerprint: 'typesafe/jev-1.13:abc',
      model: 'typesafe/jev-1.13',
      probabilities: { critical: 0.02, high: 0.9, normal: 0.05, low: 0.03 },
      score: 2,
      confidence: 0.9,
      level,
      uncertain,
      costUsd: 0.1,
      gradedAt: '2026-11-01T09:30:00.000Z',
    });

    const row = rowsIn(await overviewOf(store), 'failed')[0]!;

    assert.deepEqual(chipsIn(row, 'data-urgency'), chips);
  });
}

const watched = (store: Store, number: number, closes: number[] = [], newestFeedbackAt: string | null = null): void =>
  store.workloads.recordWatchedPullRequests('forge', [
    { number, url: pullUrl(number), closes, newestFeedbackAt, mergeable: 'MERGEABLE', headSha: `head-${number}`, draft: false, defaultSha: 'main0' },
  ]);

for (const [given, hold, options, turn, button] of [
  ['held', (store: Store) => store.autoMerge.recordHold('forge', 20, true), {}, ['held', 'held from auto-merge'], true],
  ['with feedback forge will answer', () => {}, { feedbackRepositories: ['forge'] }, ['working', 'forge is working on it'], false],
  ['not graded yet in an auto-merging repository', () => {}, AUTO_MERGE, ['working', 'forge is working on it'], false],
] as const) {
  test(`given a pull request ${given}, when the Overview is opened, then its row says ${turn[1]}`, async () => {
    const store = Store.open(':memory:');
    opened(store, 2, 20);
    watched(store, 20, [2], '2026-11-01T10:40:00.000Z');
    hold(store);
    frontier(store, [ticket(2)]);

    const row = rowsIn(await overviewOf(store, options), 'in-review')[0]!;

    assert.deepEqual(turnIn(row), turn);
    assert.equal(reviewButtonIn(row) !== null, button);
  });
}

for (const [given, tickets, heading] of [
  ['that closes no ticket forge knows', [], ['PR #20', 'forge PR #20']],
  ['whose ticket was handed to a person', [ticket(2, { forHuman: true })], ['Ticket 2', 'forge #2 PR #20']],
] as const) {
  test(`given a pull request ${given}, when the Overview is opened, then it is listed under In review, as the figure counts it`, async () => {
    const store = Store.open(':memory:');
    if (tickets.length === 0) watched(store, 20);
    else opened(store, 2, 20);
    frontier(store, [...tickets]);

    const body = await overviewOf(store);
    const rows = rowsIn(body, 'in-review');

    assert.equal(rows.length, 1);
    assert.deepEqual(headingIn(rows[0]!), heading);
    assert.deepEqual(reviewButtonIn(rows[0]!), [pullUrl(20), 'Review PR #20']);
    assert.match(textOf(body), /1 to review/);
  });
}

test('given a pull request forge is revising, when the Overview is opened, then it is not under In review', async () => {
  const store = Store.open(':memory:');
  opened(store, 2, 20);
  const start = store.workloads.startRevision({ repository: 'forge', number: 20, url: pullUrl(20) }, [2], 'revision-20', '2026-11-01T10:44:30.000Z', Number.POSITIVE_INFINITY);
  assert.ok('started' in start);
  frontier(store, [ticket(2)]);

  assert.equal(groupIn(await overviewOf(store), 'in-review'), '');
});

const settled = (store: Store, closed: number): void => {
  for (let index = 0; index < 20; index += 1) {
    grade(store, 900 + index, `old-${index}`);
    store.grades.settleRiskGrade({ repository: 'forge', number: 900 + index, headSha: `old-${index}` }, index < closed ? 'closed' : 'merged', '2026-10-01T10:00:00.000Z');
  }
};

for (const [given, closed, sampled, turn] of [
  ['drawn for a sample', 0, true, ['sampled', 'sampled for you']],
  ['waiting while auto-merge is paused', 3, false, ['paused', 'auto-merge paused']],
] as const) {
  test(`given a pull request ${given}, when the Overview is opened, then its row says ${turn[1]} and asks for review`, async () => {
    const store = Store.open(':memory:');
    settled(store, closed);
    opened(store, 2, 20);
    watched(store, 20, [2]);
    grade(store, 20, 'head-20');
    if (sampled) drawSample(store, 'forge', 20, () => true, '2026-11-01T10:35:00.000Z');
    frontier(store, [ticket(2)]);

    const row = rowsIn(await overviewOf(store, AUTO_MERGE), 'in-review')[0]!;

    assert.deepEqual(turnIn(row), turn);
    assert.deepEqual(reviewButtonIn(row), [pullUrl(20), 'Review PR #20']);
  });
}

test('given an open pull request of a repository the frontier no longer holds, when the Overview is opened, then it still has the row the figure counts', async () => {
  const store = Store.open(':memory:');
  watched(store, 20);

  const body = await overviewOf(store);

  assert.match(textOf(body), /1 to review/);
  assert.deepEqual(rowsIn(body, 'in-review').map(headingIn), [['PR #20', 'forge PR #20']]);
});

const noteIn = (row: string): string => textOf(/<p[^>]*\sdata-hand-off[^>]*>[\s\S]*?<\/p>/.exec(row)?.[0] ?? '');

test('given a ready-for-agent ticket with no standing approval, when the Overview is opened, then its row is under Ready for agent and says how to hand it off, and the figure jumps there', async () => {
  const store = Store.open(':memory:');
  frontier(store, [ticket(4, { forgeReady: false })]);

  const body = await overviewOf(store);
  const rows = rowsIn(body, 'ready-for-agent');

  assert.equal(rows.length, 1);
  assert.deepEqual(headingIn(rows[0]!), ['Ticket 4', 'forge #4 since 09-28 10:00']);
  assert.equal(noteIn(rows[0]!), 'Not handed off yet. Add forge:ready to hand it off.');
  assert.match(body, /<a href="#ready-for-agent"[^>]*\sdata-figure/);
});

const groupsIn = (body: string): string[] => [...body.matchAll(/<section id="([^"]*)"[^>]*\sdata-group/g)].map((match) => match[1]!);

const request = (number: number) => ({ number, title: `Request ${number}`, url: issueUrl(number), createdAt: '2026-09-28T10:00:00.000Z' });

test('given a pull request to review, a failed ticket, a ready-for-human ticket, a ticket to hand off and a request, when the Overview is opened, then the groups run In review, Failed, Ready for human, Ready for agent, To refine', async () => {
  const store = Store.open(':memory:');
  opened(store, 2, 20);
  ended(store, 3, 'errored', null);
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-11-01T10:00:00.000Z', tickets: [ticket(2, { forgeReady: false }), ticket(3, { forgeReady: false }), ticket(4, { forgeReady: false }), ticket(5, { forHuman: true, forgeReady: false })], closed: [], requests: [request(6)] });

  const body = await overviewOf(store);

  assert.deepEqual(groupsIn(body), ['in-review', 'failed', 'ready-for-human', 'ready-for-agent', 'to-refine']);
  assert.deepEqual(headingIn(rowsIn(body, 'ready-for-human')[0]!), ['Ticket 5', 'forge #5 since 09-28 10:00']);
  assert.deepEqual(headingIn(rowsIn(body, 'to-refine')[0]!), ['Request 6', 'forge #6 since 09-28 10:00']);
  for (const group of groupsIn(body)) assert.match(body, new RegExp(`<a href="#${group}"[^>]*\\sdata-figure`));
});

const assigneeIn = (row: string): string => textOf(/<span[^>]*\sdata-assigned[^>]*>([^<]*)</.exec(row)?.[1] ?? '');

for (const [given, forgeReady] of [
  ['a ready-for-agent ticket not handed off', false],
  ['a forge:ready ticket waiting for a slot', true],
] as const) {
  test(`given ${given} that is assigned, when the Overview is opened, then it is to do by hand, under Ready for human with who has it, and not one to hand off`, async () => {
    const store = Store.open(':memory:');
    frontier(store, [ticket(4, { forgeReady, assignees: [{ login: 'octocat', avatarUrl: '' }] })]);

    const body = await overviewOf(store);

    assert.deepEqual(groupsIn(body), ['ready-for-human']);
    assert.equal(assigneeIn(rowsIn(body, 'ready-for-human')[0]!), 'assigned to octocat');
  });
}

const foldedIn = (body: string, group: string): { summary: string; rows: number; shown: number } => {
  const section = groupIn(body, group);
  const fold = /<details[^>]*\sdata-more[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/.exec(section);
  const rows = rowsIn(body, group).length;
  const hidden = fold?.[2]!.match(/\sdata-row[\s>]/g)?.length ?? 0;
  return { summary: textOf(fold?.[1] ?? ''), rows, shown: rows - hidden };
};

for (const [requests, summary, shown] of [
  [4, '', 4],
  [7, 'Show all 7 Show fewer 3 more in To refine', 4],
] as const) {
  test(`given ${requests} requests, when the Overview is opened, then To refine shows ${shown} at once and folds the rest`, async () => {
    const store = Store.open(':memory:');
    store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-11-01T10:00:00.000Z', tickets: [], closed: [], requests: Array.from({ length: requests }, (_, index) => request(index + 2)) });

    assert.deepEqual(foldedIn(await overviewOf(store), 'to-refine'), { summary, rows: requests, shown });
  });
}

test('given a ready-for-agent ticket whose approval no longer stands, when the Overview is opened, then its row says to review it before handing it off', async () => {
  const store = Store.open(':memory:');
  frontier(store, [ticket(4, { forgeReady: false, awaitingRedispatch: true })]);

  const row = rowsIn(await overviewOf(store), 'ready-for-agent')[0]!;

  assert.equal(noteIn(row), 'Awaiting re-dispatch: it or its spec was edited after approval, or ready-for-agent came from someone without write access. Review it, then add forge:ready to hand it off.');
});
