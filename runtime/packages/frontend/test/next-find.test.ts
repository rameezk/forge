import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { AppOptions } from '../src/index.ts';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';
import { EVERY_WORKER, issueUrl, NOW, poll, pullUrl, ticket, watch } from './queue-fixtures.ts';

const overviewOf = async (store: Store, path = '/next', options: Partial<AppOptions> = {}): Promise<string> => {
  const response = await appOver(store, undefined, { ...EVERY_WORKER, ...options }).request(path);
  assert.equal(response.status, 200);
  return response.text();
};

const found = (store: Store, term: string, options: Partial<AppOptions> = {}): Promise<string> => overviewOf(store, `/next?${new URLSearchParams({ find: term })}`, options);

const titlesIn = (body: string): string[] =>
  [...body.matchAll(/<(?:a|span)[^>]*\sdata-(?:row-)?title(?=[\s>])[^>]*>([\s\S]*?)<\/(?:a|span)>/g)].map((match) => textOf(match[1]!));

const findBoxOf = (body: string): string => body.match(/<form[^>]*\srole="search"[\s\S]*?<\/form>/)?.[0] ?? '';

test('given tickets with different titles, when part of one is submitted in Find a ticket, then only the matching rows are listed and the term stays in the box', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [
    ticket(1, { title: 'Offline maps download' }),
    ticket(2, { title: 'Route cards show ascent', forHuman: true }),
    ticket(3, { title: 'Offline routes sync', forHuman: true }),
  ]);

  const body = await found(store, ' OFFLINE ');

  assert.deepEqual(titlesIn(body), ['Offline routes sync', 'Offline maps download']);
  assert.match(findBoxOf(body), /<form[^>]*action="\/next"[^>]*method="get"/);
  assert.match(findBoxOf(body), /<input[^>]*type="search"[^>]*name="find"[^>]*value="OFFLINE"/);
  assert.match(textOf(findBoxOf(body)), /Find a ticket/);
  assert.deepEqual(titlesIn(await overviewOf(store)), ['Route cards show ascent', 'Offline routes sync', 'Offline maps download']);
});

const spec = (number: number, title: string) => ({ number, title, url: `https://github.com/rameezk/forge/issues/${number}` });

test('given tickets in two repositories under two specs, when a number, a repository and part of a spec title are submitted, then only the rows that match are listed', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(12, { title: 'Alpha', parent: spec(80, 'Routes that work offline') }), ticket(120, { title: 'Beta', forHuman: true })]);
  poll(store, 'dotfiles', [ticket(7, { title: 'Gamma', parent: spec(90, 'Statement import'), forHuman: true })]);

  assert.deepEqual(titlesIn(await found(store, '12')), ['Alpha']);
  assert.deepEqual(titlesIn(await found(store, '#120')), ['Beta']);
  assert.deepEqual(titlesIn(await found(store, 'dotfiles')), ['Gamma']);
  assert.deepEqual(titlesIn(await found(store, 'work OFF')), ['Alpha']);
});

const noMatchOf = (body: string): string => textOf(body.match(/<p[^>]*\sdata-no-match[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '');

test('given no ticket that matches, when a term is submitted, then no row or group is listed and the page says nothing matches', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, { forHuman: true })]);

  const body = await found(store, 'zebra');

  assert.deepEqual(titlesIn(body), []);
  assert.doesNotMatch(body, /\sdata-group[\s>]/);
  assert.equal(noMatchOf(body), 'Nothing matches “zebra”.');
  assert.equal(noMatchOf(await found(store, 'Ticket')), '');
  assert.equal(noMatchOf(await overviewOf(store)), '');
});

const timelineOrderOf = (body: string): string[] =>
  [...body.matchAll(/<li[^>]*\sdata-(?:timeline-row|review-marker)[\s\S]*?<\/li>/g)].map(([row]) => (row.includes('data-review-marker') ? textOf(row) : titlesIn(row).join()));

test('given a search that hides tickets on either side of the review limit, when the Overview is opened, then the marker stays between the limit\u2019s two sides without counting hidden tickets', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { title: 'Alpha one' }), ticket(2, { title: 'Beta' }), ticket(3, { title: 'Alpha two' })]);
  const limited = { maxOpenPullRequests: 2 };
  const marker = 'Review limit. The free review places run out here. The tickets below keep their order and wait until a pull request merges or closes.';

  assert.deepEqual(timelineOrderOf(await found(store, 'alpha', limited)), ['Alpha one', marker, 'Alpha two']);
  assert.deepEqual(timelineOrderOf(await found(store, 'beta', limited)), ['Beta']);
});

test('given a revision running for a ticket, when the ticket\u2019s number, title or spec title, or the pull request\u2019s number, is submitted, then the running row is listed', async () => {
  const store = Store.open(':memory:');
  const start = store.workloads.startDispatch({ repository: 'forge', number: 5, url: issueUrl('forge', 5) }, 'run-5', NOW.toISOString(), Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: 40, url: pullUrl('forge', 40) } }, NOW.toISOString());
  poll(store, 'forge', [ticket(5, { title: 'Alpha', forgeReady: false, parent: spec(80, 'Routes that work offline') }), ticket(6, { title: 'Beta' })]);
  watch(store, 'forge', [{ number: 40, closes: [5] }]);
  assert.ok('started' in store.workloads.startRevision({ repository: 'forge', number: 40, url: pullUrl('forge', 40) }, [], 'run-40', NOW.toISOString(), Number.POSITIVE_INFINITY, null));

  for (const term of ['5', 'alpha', 'offline', '40']) {
    assert.deepEqual(timelineOrderOf(await found(store, term)), ['Alpha'], term);
  }
});

test('given an open pull request that closes no listed ticket, when its number is submitted, then its row is listed', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  watch(store, 'forge', [{ number: 60 }]);

  assert.deepEqual(titlesIn(await found(store, '#60')), ['PR #60']);
});

const figureTargetsOf = (body: string): string[] => [...body.matchAll(/<a href="([^"]*)" data-figure/g)].map((match) => match[1]!);

test('given a search that hides a group, when the summary is read, then each figure still leads to its group in the whole list', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { forHuman: true })]);

  const [searching, whole] = [figureTargetsOf(await found(store, 'zebra')), figureTargetsOf(await overviewOf(store))];

  assert.ok(whole.includes('#ready-for-human'));
  assert.deepEqual(searching, whole.map((anchor) => `/next${anchor}`));
});

test('given rows that name a pull request, when its number is submitted, then the in review and the done row are listed', async () => {
  const store = Store.open(':memory:');
  for (const [number, pullRequest] of [[2, 20], [3, 30]] as const) {
    const start = store.workloads.startDispatch({ repository: 'forge', number, url: issueUrl('forge', number) }, `run-${number}`, NOW.toISOString(), Number.POSITIVE_INFINITY, null);
    assert.ok('started' in start);
    store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: pullRequest, url: pullUrl('forge', pullRequest) } }, NOW.toISOString());
    if (pullRequest === 30) store.workloads.recordPullRequest(start.started, { state: 'merged', settledAt: NOW.toISOString(), rework: 0 });
  }
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: NOW.toISOString(), tickets: [ticket(2, { forgeReady: false })], closed: [{ ...ticket(3), closedAt: NOW.toISOString() }], requests: [] });
  watch(store, 'forge', [{ number: 20, closes: [2] }]);

  assert.deepEqual(titlesIn(await found(store, '20')), ['Ticket 2']);
  assert.deepEqual(titlesIn(await found(store, '#30')), ['Ticket 3']);
});

test('given the list grouped by repository or spec, when a term is submitted, then only matching rows are grouped, queued ones included, and a term matching none says so', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { title: 'Offline maps' }), ticket(2, { title: 'Route cards', forHuman: true })]);
  poll(store, 'dotfiles', [ticket(7, { title: 'Offline sync', forHuman: true }), ticket(8, { title: 'Statement import' })]);

  for (const group of ['repository', 'spec']) {
    const grouped = (term: string) => overviewOf(store, `/next?${new URLSearchParams({ group, find: term })}`);

    assert.deepEqual(titlesIn(await grouped('offline')).toSorted(), ['Offline maps', 'Offline sync']);
    assert.equal(noMatchOf(await grouped('offline')), '');
    assert.equal(noMatchOf(await grouped('zebra')), 'Nothing matches “zebra”.');
  }
});

const groupByTargetsOf = (body: string): string[] =>
  [...(body.match(/<nav[^>]*aria-label="Group by"[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/href="([^"]*)"/g)].map((match) => match[1]!.replaceAll('&amp;', '&'));

test('given a grouping and a term, when another term is submitted or another grouping followed, then the other of the two is kept', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);

  const grouped = await overviewOf(store, '/next?group=spec&find=a+%26+b');

  assert.match(findBoxOf(grouped), /<input[^>]*type="hidden"[^>]*name="group"[^>]*value="spec"/);
  assert.deepEqual(groupByTargetsOf(grouped), ['/next?find=a+%26+b', '/next?group=repository&find=a+%26+b', '/next?group=spec&find=a+%26+b']);
  assert.doesNotMatch(findBoxOf(await overviewOf(store)), /name="group"/);
  assert.deepEqual(groupByTargetsOf(await overviewOf(store)), ['/next', '/next?group=repository', '/next?group=spec']);
});
