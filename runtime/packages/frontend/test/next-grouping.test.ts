import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { RefinementRequest, SpecRef, Ticket } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';
import { EVERY_WORKER, grade, poll, ticket as queued, waitsOn } from './queue-fixtures.ts';

const NOW = '2026-11-01T10:45:00.000Z';

const issueUrl = (number: number, repository = 'forge'): string => `https://github.com/rameezk/${repository}/issues/${number}`;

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

const request = (number: number): RefinementRequest => ({ number, title: `Request ${number}`, url: issueUrl(number), createdAt: '2026-09-28T10:00:00.000Z' });

const frontier = (store: Store, repository: string, tickets: Ticket[], requests: RefinementRequest[] = []): void =>
  store.frontier.replaceFrontier({ repository, github: `rameezk/${repository}`, polledAt: '2026-11-01T10:00:00.000Z', tickets, closed: [], requests });

const overviewOf = async (store: Store, path: string): Promise<string> => {
  const response = await appOver(store, undefined, { clock: () => new Date(NOW) }).request(path);
  assert.equal(response.status, 200);
  return response.text();
};

const groupsOf = (body: string): { name: string; rows: string[] }[] =>
  (body.match(/<section[^>]*\sdata-group[\s\S]*?<\/section>/g) ?? []).map((section) => ({
    name: section.match(/aria-label="([^"]*)"/)![1]!,
    rows: section.match(/<article[^>]*\sdata-row[\s\S]*?<\/article>/g) ?? [],
  }));

const titleOf = (row: string): string => textOf(row.match(/<(a|span)\b[^>]*\sdata-row-title[^>]*>[\s\S]*?<\/\1>/)?.[0] ?? '');

const stageMarkOf = (row: string): string => row.match(/<span data-stage-mark="[\s\S]*?<\/span>/)?.[0] ?? '';

const listed = (body: string): [string, [string, string][]][] =>
  groupsOf(body).map(({ name, rows }) => [name, rows.map((row): [string, string] => [titleOf(row), textOf(stageMarkOf(row))])]);

test('given tickets in two repositories, some of them queued, when the Overview is opened grouped by Repository, then each repository has its group, each row shows its stage and queued tickets sit in it without the timeline', async () => {
  const store = Store.open(':memory:');
  frontier(store, 'forge', [ticket(2), ticket(3, { forHuman: true })], [request(4)]);
  frontier(store, 'ledger', [ticket(5, { url: issueUrl(5, 'ledger') }), ticket(6, { forgeReady: false })]);

  const body = await overviewOf(store, '/next?group=repository');

  assert.deepEqual(listed(body), [
    ['forge', [['Ticket 3', 'Ready for human'], ['Request 4', 'To refine'], ['Ticket 2', 'Waiting for slot']]],
    ['ledger', [['Ticket 6', 'Ready for agent'], ['Ticket 5', 'Waiting for slot']]],
  ]);
  assert.doesNotMatch(body, /data-timeline-row/);
  const marks = new Map(groupsOf(body).flatMap(({ rows }) => rows).map((row) => [textOf(stageMarkOf(row)), stageMarkOf(row).match(/data-icon="([^"]*)"/)?.[1]]));
  assert.deepEqual(Object.fromEntries(marks), { 'Ready for human': 'person', 'To refine': 'person', 'Ready for agent': 'person', 'Waiting for slot': 'anvil' });
});

const started = (store: Store, number: number, repository = 'forge'): number => {
  const start = store.workloads.startDispatch({ repository, number, url: issueUrl(number, repository) }, `run-${number}`, '2026-11-01T10:44:00.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  store.runs.insertRun(runRecord({ id: `run-${number}`, startTime: '2026-11-01T10:44:30.000Z' }));
  return start.started;
};

const OFFLINE: SpecRef = { number: 80, title: 'Routes that work offline', url: issueUrl(80) };

const pullUrl = (number: number): string => `https://github.com/rameezk/forge/pull/${number}`;

test('given a running dispatch and a revision of an open pull request, when grouped by Repository, then each is a running row with Open run and the spec of its ticket', async () => {
  const store = Store.open(':memory:');
  frontier(store, 'forge', [ticket(2, { parent: OFFLINE }), ticket(3, { parent: OFFLINE, forgeReady: false })]);
  store.workloads.endDispatch(started(store, 3), { state: 'done', pullRequest: { number: 103, url: pullUrl(103) } }, '2026-11-01T10:44:10.000Z');
  assert.ok('started' in store.workloads.startRevision({ repository: 'forge', number: 103, url: pullUrl(103) }, [3], 'run-103', '2026-11-01T10:44:20.000Z', Number.POSITIVE_INFINITY));
  store.runs.insertRun(runRecord({ id: 'run-103', startTime: '2026-11-01T10:44:35.000Z' }));
  started(store, 2);

  const [group, ...others] = groupsOf(await overviewOf(store, '/next?group=repository'));

  assert.deepEqual(others, []);
  assert.deepEqual(group!.rows.map((row) => [titleOf(row), textOf(stageMarkOf(row)), row.match(/href="([^"]*)" data-open-run/)?.[1]]), [
    ['Ticket 2', 'Running', '/next/runs/run-2'],
    ['Ticket 3', 'Running', '/next/runs/run-103'],
  ]);
  assert.match(textOf(group!.rows[0]!), /#2 spec #80 Running dispatch running /);
  assert.match(textOf(group!.rows[1]!), /spec #80 PR #103 Running revision running /);
});

test('given tickets under two specs and one ticket with no spec, when the Overview is opened grouped by Spec, then each spec has its group and the ticket with no spec is in a group of its own', async () => {
  const store = Store.open(':memory:');
  const sharing: SpecRef = { number: 85, title: 'Route sharing', url: issueUrl(85) };
  frontier(store, 'forge', [ticket(2, { parent: sharing }), ticket(3), ticket(4, { parent: OFFLINE, forHuman: true })]);
  frontier(store, 'ledger', [ticket(5, { url: issueUrl(5, 'ledger'), parent: sharing, forHuman: true })]);

  assert.deepEqual(listed(await overviewOf(store, '/next?group=spec')), [
    ['Spec #80 Routes that work offline', [['Ticket 4', 'Ready for human']]],
    ['Spec #85 Route sharing', [['Ticket 5', 'Ready for human'], ['Ticket 2', 'Waiting for slot']]],
    ['No spec', [['Ticket 3', 'Waiting for slot']]],
  ]);
});

const urgencyMarksOf = (row: string): [string, string][] => [...row.matchAll(/<span data-urgency="([^"]*)" title="([^"]*)"/g)].map((match): [string, string] => [match[1]!, match[2]!]);

test('given queued and running tickets, when grouped, then a row shows its urgency only when it is not plain normal and says when a blocked ticket raised it', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [queued(1), queued(2, waitsOn(['forge', 1])), queued(3), queued(4), queued(7)]);
  grade(store, 'forge', 1, 'low');
  grade(store, 'forge', 2, 'critical');
  grade(store, 'forge', 3, 'high');
  grade(store, 'forge', 4, 'normal');
  grade(store, 'forge', 7, 'high');
  started(store, 7);

  const response = await appOver(store, undefined, { ...EVERY_WORKER, clock: () => new Date(NOW) }).request('/next?group=repository');
  const rows = groupsOf(await response.text()).flatMap((group) => group.rows);
  const marks = Object.fromEntries(rows.map((row) => [titleOf(row), urgencyMarksOf(row)]));

  assert.deepEqual(marks, {
    'Ticket 7': [['high', 'Urgency high, confidence 90%']],
    'Ticket 1': [['critical', 'Urgency critical, raised by #2, which it blocks']],
    'Ticket 3': [['high', 'Urgency high, confidence 90%']],
    'Ticket 4': [],
    'Ticket 2': [['critical', 'Urgency critical, confidence 90%']],
  });
});

test('given a held ticket, when grouped by Repository, then its row says what stops it', async () => {
  const store = Store.open(':memory:');
  poll(store, 'dotfiles', [queued(1)], ['its default branch does not require an approving review']);

  const response = await appOver(store, undefined, { ...EVERY_WORKER, clock: () => new Date(NOW) }).request('/next?group=repository');
  const [group] = groupsOf(await response.text());

  assert.match(textOf(group!.rows[0]!), /held .*default branch rules are not passing/);
});

const groupByOf = (body: string): [string, string, boolean][] =>
  [...(body.match(/<nav[^>]*aria-label="Group by"[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/<a href="([^"]*)"( aria-current="true")?[^>]*>([^<]*)<\/a>/g)].map((match): [string, string, boolean] => [match[3]!, match[1]!, match[2] !== undefined]);

const figureLinksOf = (body: string): string[] => [...body.matchAll(/<a href="([^"]*)" data-figure/g)].map((match) => match[1]!);

test('given the Overview, then it opens grouped by Stage and its Group by links hold the grouping in the address', async () => {
  const store = Store.open(':memory:');
  frontier(store, 'forge', [ticket(2, { forHuman: true })]);

  for (const [path, current] of [['/next', 'Stage'], ['/next?group=repository', 'Repository'], ['/next?group=spec', 'Spec'], ['/next?group=who', 'Stage']] as const) {
    assert.deepEqual(groupByOf(await overviewOf(store, path)), [
      ['Stage', '/next', current === 'Stage'],
      ['Repository', '/next?group=repository', current === 'Repository'],
      ['Spec', '/next?group=spec', current === 'Spec'],
    ]);
  }
  assert.deepEqual(listed(await overviewOf(store, '/next')), [['Ready for human', [['Ticket 2', '']]]]);
});

test('given a list grouped by Repository, then each summary figure leads to its group in the list grouped by Stage', async () => {
  const store = Store.open(':memory:');

  const byStage = figureLinksOf(await overviewOf(store, '/next'));

  assert.ok(byStage.length > 0 && byStage.every((href) => href.startsWith('#')));
  assert.deepEqual(figureLinksOf(await overviewOf(store, '/next?group=repository')), byStage.map((href) => `/next${href}`));
});

test('given a group with more rows than it shows at once, when grouped by Repository, then the rest fold behind Show all', async () => {
  const store = Store.open(':memory:');
  frontier(store, 'forge', [2, 3, 4, 5, 6, 7, 8].map((number) => ticket(number)));

  const body = await overviewOf(store, '/next?group=repository');

  assert.match(textOf(body.match(/<details data-more[\s\S]*?<\/summary>/)![0]), /Show all 7 Show fewer 1 more in forge/);
});

test('given a low ticket raised to normal by a ticket it blocks, when grouped, then its row shows no urgency', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [queued(1), queued(2, waitsOn(['forge', 1]))]);
  grade(store, 'forge', 1, 'low');
  grade(store, 'forge', 2, 'normal');

  const response = await appOver(store, undefined, { ...EVERY_WORKER, clock: () => new Date(NOW) }).request('/next?group=repository');
  const rows = groupsOf(await response.text()).flatMap((group) => group.rows);

  assert.deepEqual(urgencyMarksOf(rows.find((row) => titleOf(row) === 'Ticket 1')!), []);
});

test('given two specs whose addresses differ only in punctuation, when grouped by Spec, then each keeps its own group', async () => {
  const store = Store.open(':memory:');
  const specIn = (repository: string): SpecRef => ({ number: 1, title: `Spec of ${repository}`, url: issueUrl(1, repository) });
  frontier(store, 'forge', [ticket(2, { parent: specIn('a.b') }), ticket(3, { parent: specIn('a_b') })]);

  const groups = groupsOf(await overviewOf(store, '/next?group=spec'));

  assert.deepEqual(groups.map(({ name, rows }) => [name, rows.length]), [['Spec #1 Spec of a_b', 1], ['Spec #1 Spec of a.b', 1]]);
});
