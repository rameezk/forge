import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { AppOptions } from '../src/index.ts';
import { appOver, runRecord } from './fixtures.ts';
import { openingTag, textOf } from './html.ts';
import { issueUrl, NOW, poll, pullUrl, ticket, watch } from './queue-fixtures.ts';

const minutesAgo = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const stripOf = async (store: Store, options: Partial<AppOptions> = {}): Promise<string> => {
  const body = await (await appOver(store, undefined, { clock: () => NOW, ...options }).request('/next')).text();
  return body.match(/<section[^>]*\sdata-activity-strip[\s\S]*?<\/section>/)?.[0] ?? '';
};

const workloadsIn = (strip: string): string[] => [...strip.matchAll(/<(a|div)[^>]*\sdata-running-workload[\s\S]*?<\/\1>/g)].map((match) => match[0]);

const dispatch = (store: Store, number: number, ranMinutes: number): void => {
  const started = store.workloads.startDispatch({ repository: 'forge', number, url: issueUrl('forge', number) }, `run-${number}`, NOW.toISOString(), 10, null);
  assert.ok('started' in started);
  store.runs.insertRun(runRecord({ id: `run-${number}`, startTime: minutesAgo(ranMinutes + 1), harnessStartTime: minutesAgo(ranMinutes), endTime: null, status: 'running' }));
};

const twoRunning = (): Store => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(4, { title: 'Queue page lists <running> work' })]);
  poll(store, 'ledger', [ticket(9, { title: 'Transfers skip holidays' })]);
  watch(store, 'ledger', [{ number: 217, closes: [9] }]);
  dispatch(store, 4, 29);
  const revision = store.workloads.startRevision({ repository: 'ledger', number: 217, url: pullUrl('ledger', 217) }, [9], 'revision-217', NOW.toISOString(), 10);
  assert.ok('started' in revision);
  return store;
};

test('given two running workloads, when /next is requested, then the strip names each with its repository and number, kind and time run, linking to its run', async () => {
  const workloads = workloadsIn(await stripOf(twoRunning()));

  assert.deepEqual(
    workloads.map((workload) => textOf(workload)).toSorted(),
    ['Queue page lists &lt;running&gt; work forge #4 dispatch running 29m 0s', 'Transfers skip holidays ledger PR #217 revision running 0s'],
  );
  const [first] = workloads.filter((workload) => workload.includes('forge #4'));
  assert.match(first!, /^<a[^>]*\shref="\/runs\/run-4"/);
  assert.match(first!, new RegExp(`data-elapsed-since="${minutesAgo(29)}"`));
  assert.match(workloads.find((workload) => workload.includes('PR #217'))!, /^<div/);
});

const limitIn = (strip: string): string => strip.match(/<div[^>]*\sdata-running-limit[\s\S]*?<\/div>/)?.[0] ?? '';

test('given as many running workloads as the running limit allows, when /next is requested, then the running limit is marked as full', async () => {
  const limit = limitIn(await stripOf(twoRunning(), { maxConcurrent: 2 }));

  assert.equal(textOf(limit), 'Running 2 of 2 running');
  assert.match(openingTag(limit), /\sdata-full[\s>]/);
});

test('given no workload running, when /next is requested, then the strip says nothing is running and the running limit is not marked as full', async () => {
  const strip = await stripOf(Store.open(':memory:'), { maxConcurrent: 2 });

  assert.match(textOf(strip), /Nothing is running/);
  assert.deepEqual(workloadsIn(strip), []);
  assert.equal(textOf(limitIn(strip)), 'Running 0 of 2 running');
  assert.doesNotMatch(openingTag(limitIn(strip)), /data-full/);
});

const openPullRequest = (store: Store, number: number): void => {
  const started = store.workloads.startDispatch({ repository: 'forge', number, url: issueUrl('forge', number) }, `run-${number}`, NOW.toISOString(), 10, null);
  assert.ok('started' in started);
  store.workloads.endDispatch(started.started, { state: 'done', pullRequest: { number: 100 + number, url: pullUrl('forge', 100 + number) } }, NOW.toISOString());
};

const reviewIn = (strip: string): string => strip.match(/<a[^>]*\sdata-review-limit[\s\S]*?<\/a>/)?.[0] ?? '';

const placesIn = (review: string): string[] => [...review.matchAll(/data-place="([a-z]+)"/g)].map((match) => match[1]!);

test('given open pull requests and a dispatch on the way, when /next is requested, then the strip shows the review limit\'s places as open, on the way and free', async () => {
  const store = twoRunning();
  openPullRequest(store, 5);
  openPullRequest(store, 6);

  const review = reviewIn(await stripOf(store, { maxOpenPullRequests: 4 }));

  assert.equal(textOf(review), 'Review 3 of 4 places');
  assert.deepEqual(placesIn(review), ['open', 'open', 'coming', 'free']);
  assert.match(review, /role="img" aria-label="2 open, 1 on the way, 1 free"/);
  assert.match(openingTag(review), /\shref="\/queue"/);
  assert.match(openingTag(review), /title="Forge keeps at most 4 pull requests open or on the way\. Now: 2 open, 1 dispatch that will open one\."/);
  assert.doesNotMatch(openingTag(review), /data-full/);
});

test('given more pull requests than the review limit allows, when /next is requested, then it is marked as full with no place free', async () => {
  const store = Store.open(':memory:');
  openPullRequest(store, 5);
  openPullRequest(store, 6);

  const review = reviewIn(await stripOf(store, { maxOpenPullRequests: 1 }));

  assert.equal(textOf(review), 'Review 2 of 1 places');
  assert.deepEqual(placesIn(review), ['open', 'open']);
  assert.match(openingTag(review), /\sdata-full[\s>]/);
});

test('given no review limit, when /next is requested, then the strip shows none', async () => {
  assert.equal(reviewIn(await stripOf(twoRunning(), { maxOpenPullRequests: null })), '');
});

test('given the new UI, when /next is requested, then the live indicator is in the strip, after the limits, and nowhere else', async () => {
  const body = await (await appOver(Store.open(':memory:')).request('/next')).text();
  const strip = body.match(/<section[^>]*\sdata-activity-strip[\s\S]*?<\/section>/)![0];

  assert.equal(body.match(/\sdata-live[\s>]/g)?.length, 1);
  assert.match(strip, /data-review-limit[\s\S]*<span id="live" role="status" data-live data-version="/);
});
