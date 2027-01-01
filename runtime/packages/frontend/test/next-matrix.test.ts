import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { Ticket } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';

const url = (number: number): string => `https://github.com/rameezk/forge/issues/${number}`;

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: url(number),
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

const NOW = new Date('2026-11-01T12:00:00.000Z');

const poll = (store: Store, repository: string, tickets: Ticket[], { requests = [], polledAt = '2026-11-01T10:15:30.000Z' }: { requests?: number[]; polledAt?: string } = {}): void =>
  store.frontier.replaceFrontier({
    repository,
    github: `rameezk/${repository}`,
    polledAt,
    tickets,
    closed: [],
    requests: requests.map((number) => ({ number, title: `Request ${number}`, url: url(number), createdAt: '2026-09-28T10:00:00.000Z' })),
  });

const twoRepositories = (): Store => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { forHuman: true }), ticket(2, { forgeReady: true }), ticket(3, { forgeReady: true }), ticket(4, { blocked: true })]);
  poll(store, 'ledger', [ticket(5), ticket(6, { forHuman: true })], { requests: [7], polledAt: '2026-10-31T09:05:00.000Z' });
  return store;
};

const matrixOf = async (store: Store, options: Parameters<typeof appOver>[2] = {}): Promise<string> => {
  const response = await appOver(store, undefined, { clock: () => NOW, ...options }).request('/next');
  assert.equal(response.status, 200);
  return (await response.text()).match(/<section[^>]*\sdata-matrix[\s>][\s\S]*?<\/section>/)?.[0] ?? '';
};

const STAGE_ORDER = ['to-refine', 'blocked', 'ready-for-human', 'ready-for-agent', 'waiting-for-slot', 'running', 'in-review', 'failed', 'done'];

const rowsOf = (matrix: string): string[] => [...matrix.matchAll(/<tr[^>]*\sdata-matrix-row="[\s\S]*?<\/tr>/g)].map((match) => match[0]);

const countsIn = (row: string): [string, string][] =>
  [...row.matchAll(/<td[^>]*\sdata-stage-count="([^"]*)"[^>]*>([\s\S]*?)<\/td>/g)].map((match) => [match[1]!, textOf(match[2]!).replace('· ', '')]);

const countsBy = (values: string): [string, string][] => values.split(' ').map((value, index) => [STAGE_ORDER[index]!, value]);

test('given two repositories with tickets in different stages, when /next is opened, then the matrix counts each repository by stage under the nine stages and totals them', async () => {
  const matrix = await matrixOf(twoRepositories());

  const headings = [...matrix.matchAll(/<th[^>]*\sdata-stage="([^"]*)"[^>]*>([\s\S]*?)<\/th>/g)].map((match) => [match[1], textOf(match[2]!)]);
  assert.deepEqual(headings, [
    ['to-refine', 'To refine'],
    ['blocked', 'Blocked'],
    ['ready-for-human', 'Ready for human'],
    ['ready-for-agent', 'Ready for agent'],
    ['waiting-for-slot', 'Waiting for slot'],
    ['running', 'Running'],
    ['in-review', 'In review'],
    ['failed', 'Failed'],
    ['done', 'Done'],
  ]);
  const [forge, ledger] = rowsOf(matrix);
  assert.match(forge!, /href="https:\/\/github\.com\/rameezk\/forge"[^>]*>forge</);
  assert.deepEqual(countsIn(forge!), countsBy('0 1 1 0 2 0 0 0 0'));
  assert.deepEqual(countsIn(ledger!), countsBy('1 0 1 1 0 0 0 0 0'));
  const totals = matrix.match(/<tr[^>]*\sdata-matrix-totals[\s\S]*?<\/tr>/)?.[0] ?? '';
  assert.match(textOf(totals), /^All repositories /);
  assert.match(textOf(totals), / 2 repos$/);
  assert.deepEqual(countsIn(totals), countsBy('1 1 2 1 2 0 0 0 0'));
});

test('given a display time zone, when /next is opened, then each repository says when it was last polled, with the date when that was not today', async () => {
  const store = twoRepositories();
  store.frontier.recordFrontierError({ repository: 'trailhead', github: 'rameezk/trailhead', message: 'GitHub answered 401', failedAt: '2026-11-01T10:00:00.000Z' });

  const matrix = await matrixOf(store, { timeZone: 'Africa/Johannesburg' });

  const polled = rowsOf(matrix).map((row) => textOf(row.match(/<td[^>]*\sdata-polled[^>]*>[\s\S]*?<\/td>/)?.[0] ?? ''));
  assert.deepEqual(polled, ['12:15', '10-31 11:05', 'never']);
});

test('given the matrix, when /next is opened, then each stage heading carries the icon of who acts there, and Blocked none', async () => {
  const matrix = await matrixOf(twoRepositories());

  const icons = [...matrix.matchAll(/<th[^>]*\sdata-stage="[^"]*"[^>]*>([\s\S]*?)<\/th>/g)].map((match) => /data-icon="([^"]*)"/.exec(match[1]!)?.[1] ?? 'none');

  assert.deepEqual(icons, ['person', 'none', 'person', 'person', 'anvil', 'anvil', 'person', 'cross', 'tick']);
  assert.match(matrix, /<svg[^>]*data-icon="person"[^>]*aria-label="A person acts here"/);
  assert.match(matrix, /<svg[^>]*data-icon="anvil"[^>]*aria-label="Forge acts here"/);
});

const stopsIn = (matrix: string): (string | null)[] =>
  rowsOf(matrix).map((row) => {
    const mark = row.match(/<span[^>]*\sdata-stopped[^>]*>([\s\S]*?)<\/span>/)?.[1];
    return mark === undefined ? null : textOf(mark);
  });

test('given repositories whose rules are not passing or whose last poll failed, when /next is opened, then their rows alone are marked as stopped with the reason', async () => {
  const store = twoRepositories();
  for (const repository of ['almanac', 'trailhead']) poll(store, repository, []);
  store.frontier.recordBranchRules({ repository: 'almanac', github: 'rameezk/almanac', failures: ['its default branch does not require an approving review'] });
  store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: [] });
  store.frontier.recordBranchRules({ repository: 'ledger', github: 'rameezk/ledger', failures: ['no review'] });
  store.frontier.recordFrontierError({ repository: 'ledger', github: 'rameezk/ledger', message: 'GitHub answered <401>', failedAt: '2026-11-01T10:00:00.000Z' });
  store.frontier.recordFrontierError({ repository: 'trailhead', github: 'rameezk/trailhead', message: 'GitHub answered 502', failedAt: '2026-11-01T10:00:00.000Z' });

  const matrix = await matrixOf(store);

  assert.deepEqual(stopsIn(matrix), [
    'Stopped: branch rules failing',
    null,
    'Stopped: last poll failed, branch rules failing',
    'Stopped: last poll failed',
  ]);
});

test('given the matrix, when /next is opened, then it also holds a folded list of repositories, each with only its non-zero counts and any stop', async () => {
  const store = twoRepositories();
  store.frontier.recordBranchRules({ repository: 'ledger', github: 'rameezk/ledger', failures: ['no review'] });

  const list = (await matrixOf(store)).match(/<details[^>]*\sdata-matrix-list[\s\S]*?<\/details>/)?.[0] ?? '';

  assert.doesNotMatch(list, /<details[^>]*\sopen/);
  assert.equal(textOf(list.match(/<summary[\s\S]*?<\/summary>/)?.[0] ?? ''), 'By repository 2 1 stopped');
  assert.deepEqual([...list.matchAll(/<li[^>]*\sdata-matrix-item="([^"]*)"[^>]*>([\s\S]*?)<\/li>/g)].map((match) => [match[1], textOf(match[2]!)]), [
    ['forge', 'forge polled 10:15 1 blocked 1 ready for human 2 waiting for slot'],
    ['ledger', 'ledger polled 10-31 09:05 Stopped: branch rules failing 1 to refine 1 ready for human 1 ready for agent'],
  ]);
});

test('given a repository whose GitHub name is not one, when /next is opened, then the matrix names it without a link', async () => {
  const store = Store.open(':memory:');
  store.frontier.replaceFrontier({ repository: 'odd', github: 'rameezk/odd/../../login', polledAt: NOW.toISOString(), tickets: [], closed: [], requests: [] });

  const matrix = await matrixOf(store);

  assert.match(textOf(matrix), /odd/);
  assert.doesNotMatch(matrix, /<a\s/);
});
