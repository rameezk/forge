import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { AppOptions } from '../src/index.ts';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';
import { EVERY_WORKER, grade, issueUrl, NOW, poll, pullUrl, ticket } from './queue-fixtures.ts';

const overviewOf = async (store: Store, options: Partial<AppOptions> = {}): Promise<string> => {
  const response = await appOver(store, undefined, { ...EVERY_WORKER, ...options }).request('/next');
  assert.equal(response.status, 200);
  return response.text();
};

const timelineOf = (body: string): string => body.match(/<section[^>]*\sid="with-forge"[\s\S]*?<\/section>/)?.[0] ?? '';

const rowsOf = (timeline: string): [string, string][] =>
  [...timeline.matchAll(/<li[^>]*\sdata-timeline-row="([^"]*)"[\s\S]*?<\/li>/g)].map((match) => [match[1]!, textOf(match[0].match(/data-title[^>]*>([\s\S]*?)<\/(?:a|span)>/)?.[1] ?? '')]);

const dispatch = (store: Store, number: number, startedAt: string): void => {
  const start = store.workloads.startDispatch({ repository: 'forge', number, url: issueUrl('forge', number) }, `run-${number}`, startedAt, Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
};

test('given one running workload and three queued tickets, when the Overview is opened, then the running workload leads the timeline, the tickets follow in start order and no ticket shows a position', async () => {
  const store = Store.open(':memory:');
  dispatch(store, 1, NOW.toISOString());
  poll(store, 'forge', [1, 2, 3, 4].map((number) => ticket(number)));
  grade(store, 'forge', 4, 'critical');
  grade(store, 'forge', 3, 'high');

  const timeline = timelineOf(await overviewOf(store, { timeZone: 'UTC' }));

  assert.deepEqual(rowsOf(timeline), [
    ['running', 'Ticket 1'],
    ['queued', 'Ticket 4'],
    ['queued', 'Ticket 3'],
    ['queued', 'Ticket 2'],
  ]);
  assert.match(textOf(timeline), /^Running, then waiting for a slot 4 1 of 1 running, then the start order/);
  assert.doesNotMatch(timeline, /<ol[^>]*\bstart=|list-decimal/);
  assert.match(textOf(timeline), /Ticket 4 forge #4 since 09-28 10:00 Ticket 3 forge #3 since 09-28 10:00 Ticket 2 forge #2/);
  assert.equal(linksTo(timeline, '/queue'), 1);
});

const pullWorkload = (store: Store, kind: 'revision' | 'conflict resolution', number: number, startedAt: string): void => {
  const pull = { repository: 'forge', number, url: pullUrl('forge', number) };
  const started =
    kind === 'revision'
      ? store.workloads.startRevision(pull, [], `run-${number}`, startedAt, Number.POSITIVE_INFINITY, null)
      : store.workloads.startConflictResolution(pull, [], `run-${number}`, startedAt, Number.POSITIVE_INFINITY, { headSha: 'head', defaultSha: 'default' });
  assert.ok('started' in started);
};

const runningRowsOf = (timeline: string): [string, string][] =>
  [...timeline.matchAll(/<li[^>]*\sdata-timeline-row="running"[\s\S]*?<\/li>/g)].map((match) => [textOf(match[0]), /<a[^>]*href="([^"]*)"[^>]*>Open run<\/a>/.exec(match[0])?.[1] ?? '']);

test('given a running dispatch, revision and conflict resolution, when the Overview is opened, then each leads the timeline with its kind, how long it has run and Open run', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(5)]);
  const minutesAgo = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();
  for (const [number, startedAt] of [[1, 30], [2, 20], [3, 10]] as const) {
    store.runs.insertRun(runRecord({ id: `run-${number}`, status: 'running', startTime: minutesAgo(startedAt), endTime: null }));
  }
  dispatch(store, 1, NOW.toISOString());
  pullWorkload(store, 'revision', 2, NOW.toISOString());
  pullWorkload(store, 'conflict resolution', 3, NOW.toISOString());

  const timeline = timelineOf(await overviewOf(store, { maxConcurrent: 4, timeZone: 'UTC' }));

  assert.deepEqual(runningRowsOf(timeline), [
    ['Ticket 1 forge #1 dispatch running 30m 0s since 11:30 Open run', '/next/runs/run-1'],
    ['forge PR #2 forge PR #2 revision running 20m 0s since 11:40 Open run', '/next/runs/run-2'],
    ['forge PR #3 forge PR #3 conflict resolution running 10m 0s since 11:50 Open run', '/next/runs/run-3'],
  ]);
  assert.deepEqual(rowsOf(timeline).map(([state]) => state), ['running', 'running', 'running', 'queued']);
});

const linksTo = (markup: string, href: string): number => markup.split(`href="${href}"`).length - 1;

test('given queued tickets, one of them in a stopped repository, when the Overview is opened, then the held ticket follows the start order with what stops it and the group has one link to the Queue', async () => {
  const store = Store.open(':memory:');
  poll(store, 'dotfiles', [ticket(1)], ['its default branch does not require an approving review']);
  poll(store, 'forge', [ticket(2, { parent: { number: 9, title: 'A spec', url: issueUrl('forge', 9) } })]);

  const timeline = timelineOf(await overviewOf(store, { timeZone: 'UTC' }));

  assert.deepEqual(rowsOf(timeline), [
    ['queued', 'Ticket 2'],
    ['held', 'Ticket 1'],
  ]);
  assert.match(textOf(timeline), /Ticket 2 forge #2 spec #9 since 09-28 10:00 Ticket 1 dotfiles #1 held Its repository&#39;s default branch rules are not passing/);
  assert.match(timeline, new RegExp(`<a href="${issueUrl('forge', 9)}"[^>]*title="#9 A spec"`));
  assert.equal(linksTo(timeline, '/queue'), 1);
});

test('given nothing running or queued, when the Overview is opened, then it has no timeline', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { forHuman: true })]);

  assert.equal(timelineOf(await overviewOf(store)), '');
});

test('given queued and held tickets, when the Overview is opened, then each says since when it has been open', async () => {
  const store = Store.open(':memory:');
  poll(store, 'dotfiles', [ticket(1)], ['its default branch does not require an approving review']);
  poll(store, 'forge', [ticket(2, { createdAt: NOW.toISOString() })]);

  const timeline = textOf(timelineOf(await overviewOf(store, { timeZone: 'UTC' })));

  assert.match(timeline, /Ticket 2 forge #2 since 12:00 /);
  assert.match(timeline, /Ticket 1 dotfiles #1 held .*passing since 09-28 10:00$/);
});

test('given a ticket whose address is not on GitHub, when the Overview is opened, then its title is not a link', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { url: 'javascript:alert(1)' })]);

  const timeline = timelineOf(await overviewOf(store));

  assert.deepEqual(rowsOf(timeline), [['queued', 'Ticket 1']]);
  assert.doesNotMatch(timeline, /href="javascript:/);
});
