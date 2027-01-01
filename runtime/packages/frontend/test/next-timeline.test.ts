import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { AppOptions } from '../src/index.ts';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';
import { EVERY_WORKER, grade, issueUrl, NOW, poll, pullUrl, ticket, waitsOn } from './queue-fixtures.ts';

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
  assert.match(textOf(timeline), /Ticket 4 forge #4 since .*Ticket 3 forge #3 since .*Ticket 2 forge #2/);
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
  assert.match(textOf(timeline), /Ticket 2 forge #2 spec #9 since 09-28 10:00 held Ticket 1 Its repository&#39;s default branch rules are not passing dotfiles #1/);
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
  assert.match(timeline, /held Ticket 1 .*passing dotfiles #1 .*since 09-28 10:00$/);
});

test('given a ticket whose address is not on GitHub, when the Overview is opened, then its title is not a link', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1, { url: 'javascript:alert(1)' })]);

  const timeline = timelineOf(await overviewOf(store));

  assert.deepEqual(rowsOf(timeline), [['queued', 'Ticket 1']]);
  assert.doesNotMatch(timeline, /href="javascript:/);
});

const standingsOf = (timeline: string): [string, string, string][] =>
  [...timeline.matchAll(/<li[^>]*\sdata-timeline-row="queued"[\s\S]*?<\/li>/g)].map((match) => {
    const part = (attribute: string): string => textOf(match[0].match(new RegExp(`\\s${attribute}[^>]*>([^<]*)<`))?.[1] ?? '');
    return [part('data-title'), part('data-urgency'), part('data-urgency-source')];
  });

test('given a queued ticket graded high with confidence, when the Overview is opened, then it shows the level and that Jev graded it', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  grade(store, 'forge', 1, 'high');

  const timeline = timelineOf(await overviewOf(store));

  assert.deepEqual(standingsOf(timeline), [['Ticket 1', 'high', 'graded by Jev, 90% sure']]);
});

test('given a queued ticket graded high but uncertain, when the Overview is opened, then it is ordered as normal and says Jev was unsure', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);
  grade(store, 'forge', 1, 'high', true);

  const timeline = timelineOf(await overviewOf(store));

  assert.deepEqual(standingsOf(timeline), [['Ticket 1', 'normal', 'Jev said high but was unsure (90%)']]);
});

test('given a queued ticket that blocks a more urgent queued ticket, when the Overview is opened, then it shows the raised level and which ticket raised it', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, waitsOn(['forge', 1]))]);
  poll(store, 'dotfiles', [ticket(3), ticket(4, waitsOn(['forge', 5]))]);
  poll(store, 'notes', [ticket(6, waitsOn(['dotfiles', 3]))]);
  grade(store, 'forge', 1, 'low');
  grade(store, 'forge', 2, 'high');
  grade(store, 'notes', 6, 'critical');

  const timeline = timelineOf(await overviewOf(store));

  assert.deepEqual(standingsOf(timeline), [
    ['Ticket 3', 'critical', 'raised by notes#6, which it blocks'],
    ['Ticket 1', 'high', 'raised by #2, which it blocks'],
  ]);
});

test('given a queued ticket that is not graded, when the Overview is opened, then it is ordered as normal and says it is not graded yet', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1)]);

  const timeline = timelineOf(await overviewOf(store));

  assert.deepEqual(standingsOf(timeline), [['Ticket 1', 'normal', 'not graded yet']]);
});

test('given a box that starts tickets oldest first, when the Overview is opened, then each queued ticket shows its age and none shows urgency', async () => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2, { createdAt: '2026-09-26T12:00:00Z' }), ticket(3, waitsOn(['forge', 1]))]);
  grade(store, 'forge', 1, 'high');
  grade(store, 'forge', 3, 'critical');

  const timeline = timelineOf(await overviewOf(store, { dispatchOrder: 'oldest' }));

  assert.deepEqual(
    [...timeline.matchAll(/\sdata-age[^>]*>([^<]*)</g)].map((match) => match[1]),
    ['open 3 days', 'open 1 day'],
  );
  assert.doesNotMatch(timeline, /data-urgency/);
  assert.doesNotMatch(textOf(timeline), /urgency|critical|high|normal|Jev|graded|raised/i);
});

const heldStandingOf = (timeline: string): string => textOf(/<li[^>]*\sdata-timeline-row="held"[\s\S]*?<\/li>/.exec(timeline)?.[0].match(/<span data-held-standing[^>]*>([\s\S]*?)<\/span>\s*<\/span>/)?.[1] ?? '');

test('given a held ticket, when the Overview is opened, then it says what stops it and shows its urgency and where that came from', async () => {
  const store = Store.open(':memory:');
  poll(store, 'dotfiles', [ticket(1)], ['its default branch does not require an approving review']);
  grade(store, 'dotfiles', 1, 'high');

  const byUrgency = timelineOf(await overviewOf(store));
  const oldestFirst = timelineOf(await overviewOf(store, { dispatchOrder: 'oldest' }));

  assert.equal(heldStandingOf(byUrgency), 'high graded by Jev, 90% sure');
  assert.match(textOf(byUrgency), /held Ticket 1 Its repository&#39;s default branch rules are not passing dotfiles #1/);
  assert.equal(heldStandingOf(oldestFirst), 'open 1 day');
});
