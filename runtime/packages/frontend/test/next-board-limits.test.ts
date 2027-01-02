import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, type Ticket } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';

const NOW = '2026-09-30T12:00:00.000Z';

const ticket = (number: number, fields: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...fields,
});

const storeWith = (...numbers: number[]): Store => {
  const store = Store.open(':memory:');
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: NOW, requests: [], closed: [], tickets: numbers.map((number) => ticket(number)) });
  return store;
};

const dispatch = (store: Store, number: number): number => {
  const start = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, NOW, Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  return start.started;
};

const openPullRequest = (store: Store, number: number): void =>
  store.workloads.endDispatch(dispatch(store, number), { state: 'done', pullRequest: { number: number + 100, url: `https://github.com/rameezk/forge/pull/${number + 100}` } }, NOW);

const boardAt = async (store: Store, maxConcurrent: number, maxOpenPullRequests: number | null): Promise<string> => {
  const response = await appOver(store, undefined, { clock: () => new Date(NOW), maxConcurrent, maxOpenPullRequests }).request('/next/board');
  assert.equal(response.status, 200);
  return response.text();
};

const headersOf = (body: string, stage: string): string[] => [
  body.match(new RegExp(`<div data-column-header="${stage}"[\\s\\S]*?</div>`))![0],
  body.match(new RegExp(`<div data-column="${stage}"[^>]*>(<header data-stage-header[\\s\\S]*?</header>)`))![1]!,
];

const limitOf = (header: string) => {
  const limit = header.match(/<span data-header-limit[\s\S]*<\/span>/)?.[0];
  if (limit === undefined) return null;
  return {
    text: textOf(limit),
    full: /^<span[^>]*\sdata-full[\s>]/.test(limit),
    marks: [...limit.matchAll(/<i data-(?:slot|place)="([^"]*)"/g)].map((match) => match[1]),
  };
};

const heldIn = (body: string): string[] =>
  (body.match(/<article[\s\S]*?<\/article>/g) ?? []).filter((card) => /\sdata-held[\s>]/.test(card)).map((card) => card.match(/data-ticket="(\d+)"/)![1]!);

test('given every running slot in use, when the Board under /next is requested, then the Running headers show every slot in use and are full', async () => {
  const store = storeWith(1, 2);
  dispatch(store, 1);
  dispatch(store, 2);

  const body = await boardAt(store, 2, null);

  for (const header of headersOf(body, 'running')) assert.deepEqual(limitOf(header), { text: '2 of 2 slots', full: true, marks: ['used', 'used'] });
});

test('given one workload under a running limit of two, when the Board under /next is requested, then the Running headers show one of two slots and are not full', async () => {
  const store = storeWith(1);
  dispatch(store, 1);

  const body = await boardAt(store, 2, null);

  for (const header of headersOf(body, 'running')) assert.deepEqual(limitOf(header), { text: '1 of 2 slots', full: false, marks: ['used', 'free'] });
});

test('given the review limit is holding a queued ticket back, when the Board under /next is requested, then the In review headers show the places and the held ticket is marked', async () => {
  const store = storeWith(1, 2, 3);
  openPullRequest(store, 1);
  dispatch(store, 2);

  const body = await boardAt(store, 1, 2);

  for (const header of headersOf(body, 'running')) assert.equal(limitOf(header)!.full, true);
  for (const header of headersOf(body, 'in-review')) assert.deepEqual(limitOf(header), { text: '2 of 2 places', full: true, marks: ['open', 'coming'] });
  assert.deepEqual(heldIn(body), ['3']);
});

test('given free review places, when the Board under /next is requested, then the In review headers show them and no ticket is marked as held', async () => {
  const store = storeWith(1, 2, 3);
  openPullRequest(store, 1);
  dispatch(store, 2);

  const body = await boardAt(store, 2, 3);

  for (const header of headersOf(body, 'in-review')) assert.deepEqual(limitOf(header), { text: '2 of 3 places', full: false, marks: ['open', 'coming', 'free'] });
  assert.deepEqual(heldIn(body), []);
});

test('given the review limit is off, when the Board under /next is requested, then the In review headers show no places and keep their subtitle', async () => {
  const store = storeWith(1);
  openPullRequest(store, 1);

  for (const header of headersOf(await boardAt(store, 2, null), 'in-review')) {
    assert.equal(limitOf(header), null);
    assert.match(textOf(header), /Needs a human in the loop/);
  }
});

test('given the Board under /next, when it is requested, then the running count shows only in the Running headers and the activity strip', async () => {
  const store = storeWith(1);
  dispatch(store, 1);

  const body = await boardAt(store, 2, null);
  const outsideTheStrip = textOf(body.replace(/<section[^>]*data-activity-strip[\s\S]*?<\/section>/, ''));

  assert.equal(outsideTheStrip.match(/\b1 of 2 slots\b/g)?.length, headersOf(body, 'running').length);
  assert.doesNotMatch(outsideTheStrip, /\b1 of 2\b(?! slots)|Running 1 \/ 2/);
});
