import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Store, type BoxSample } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { openingTag, slice, textOf } from './html.ts';

const GIB = 1024 ** 3;
const NOW = '2026-10-17T12:00:00.000Z';
const MINUTE = 60_000;

const minutesAgo = (minutes: number): string => new Date(Date.parse(NOW) - minutes * MINUTE).toISOString();

interface Figures {
  used?: number;
  limit?: number | null;
  box?: number;
  cpu?: number | null;
  space?: number;
  inodes?: number;
}

const sample = (minutes: number, { used = 4.7, limit = 6.1, box = 9.2, cpu = 0.37, space = 0.42, inodes = 0.9 }: Figures = {}): BoxSample => ({
  sampledAt: minutesAgo(minutes),
  workloadMemory: { usedBytes: Math.round(used * GIB), limitBytes: limit === null ? null : Math.round(limit * GIB) },
  memory: { usedBytes: Math.round(box * GIB), totalBytes: Math.round(15.6 * GIB) },
  cpuTotals: { busy: 0, total: 0 },
  cpu,
  disk: { space, inodes },
});

const boxTab = async (t: TestContext, ...samples: BoxSample[]): Promise<string> => {
  const store = Store.open(':memory:');
  t.after(() => store.close());
  for (const each of samples) store.box.recordSample(each);
  return (await appOver(store, undefined, { clock: () => new Date(NOW) }).request('/insights?tab=box')).text();
};

type Reading = 'cpu' | 'memory' | 'space' | 'inodes';

const tileOf = (page: string, reading: Reading): string => slice(page, new RegExp(`<section[^>]*\\sdata-reading="${reading}"[\\s\\S]*?</section>`));

const readingOf = (page: string, reading: Reading): string => textOf(tileOf(page, reading));

const lineOf = (page: string, reading: Reading): { points: number; runs: number } => {
  const path = / d="([^"]*)"/.exec(tileOf(page, reading))?.[1] ?? '';
  return { points: path.match(/[ML]/g)?.length ?? 0, runs: path.match(/M/g)?.length ?? 0 };
};

const meterOf = (page: string): string => openingTag(slice(page, /<div[^>]*\srole="meter"[\s\S]*?<\/div>/));

test('given samples from the last hour, when the Box tab is opened, then each of the four readings shows the latest value and that hour, with the whole box\'s memory and no filter', async (t) => {
  const page = await boxTab(
    t,
    sample(90, { used: 6, cpu: 1, space: 0.99, inodes: 0.99 }),
    sample(1, { used: 1, cpu: 0.1, space: 0.5, inodes: 0.95 }),
    sample(0),
  );

  assert.equal(readingOf(page, 'cpu'), 'CPU 37% Last hour: 10% to 37%');
  assert.equal(readingOf(page, 'memory'), 'Workload memory 4.7 of 6.1 GiB Whole box: 9.2 of 15.6 GiB Last hour: 1.0 to 4.7 GiB');
  assert.equal(readingOf(page, 'space'), 'Disk space 42% free Last hour: 42% to 50% free');
  assert.equal(readingOf(page, 'inodes'), 'Inodes 90% free Last hour: 90% to 95% free');
  for (const reading of ['cpu', 'memory', 'space', 'inodes'] as const) assert.deepEqual(lineOf(page, reading), { points: 2, runs: 1 }, reading);
  assert.match(meterOf(page), /aria-valuenow="4\.7"[^>]*aria-valuemax="6\.1"/);
  assert.match(slice(page, /<a[^>]*\sdata-tab="box"[\s\S]*?<\/a>/), /aria-current="page"[\s\S]*>Box</);
  assert.doesNotMatch(page, /data-filters|data-range-preset|<select|<input/);
});

test('given minutes with no sample in the last hour, when the Box tab is opened, then the line breaks across them', async (t) => {
  const page = await boxTab(t, sample(40), sample(39), sample(1), sample(0));

  assert.deepEqual(lineOf(page, 'cpu'), { points: 4, runs: 2 });
});

test('given a sample with no CPU figure yet, when the Box tab is opened, then CPU shows none rather than zero', async (t) => {
  const page = await boxTab(t, sample(0, { cpu: null }));

  assert.equal(readingOf(page, 'cpu'), 'CPU No figure No samples in the last hour');
});

test('given no sample has been saved, when the Box tab is opened, then it says the box has not been sampled yet', async (t) => {
  const page = await boxTab(t);

  assert.match(textOf(page), /The box has not been sampled yet\./);
  assert.equal(meterOf(page), '');
  assert.doesNotMatch(page, /GiB/);
});

test('given workload memory has no shared limit, when the Box tab is opened, then it reads what is in use and draws no meter', async (t) => {
  const page = await boxTab(t, sample(0, { limit: null }));

  assert.match(readingOf(page, 'memory'), /^Workload memory 4\.7 GiB, no shared limit /);
  assert.equal(meterOf(page), '');
});

const levels: [number, RegExp, string][] = [
  [0.15, /text-fg/, 'Inodes 15% free'],
  [0.13, /text-warning/, 'Inodes 13% free Low: below 15% free'],
  [0.1, /text-warning/, 'Inodes 10% free Low: below 15% free'],
  [0.09, /text-error/, 'Inodes 9% free Very low: below 10% free'],
];

for (const [inodes, tone, reading] of levels) {
  test(`given ${inodes * 100}% of inodes free, when the Box tab is opened, then the reading reads "${reading}" in its colour`, async (t) => {
    const page = await boxTab(t, sample(0, { inodes }));

    assert.ok(readingOf(page, 'inodes').startsWith(`${reading} Last hour:`), readingOf(page, 'inodes'));
    assert.match(openingTag(slice(tileOf(page, 'inodes'), /<p[^>]*\sdata-value[\s\S]*?<\/p>/)), tone);
    assert.equal(readingOf(page, 'space').includes('below'), false);
  });
}

test('given the last sample is more than 5 minutes old, when the Box tab is opened, then every reading is marked as old and it says when the box was last sampled', async (t) => {
  const page = await boxTab(t, sample(6));

  assert.match(textOf(page), /These readings are old: the box was last sampled at 2026-10-17 11:54\./);
  for (const reading of ['cpu', 'memory', 'space', 'inodes'] as const) assert.match(readingOf(page, reading), / Old /, reading);
});

test('given the last sample is 5 minutes old, when the Box tab is opened, then no reading is marked as old', async (t) => {
  const page = await boxTab(t, sample(5));

  assert.doesNotMatch(textOf(page), /\bold\b/i);
});

test('given a figure that held all hour, when the Box tab is opened, then it is given once rather than as a range', async (t) => {
  const page = await boxTab(t, sample(1), sample(0));

  assert.equal(readingOf(page, 'cpu'), 'CPU 37% Last hour: 37%');
  assert.equal(readingOf(page, 'inodes'), 'Inodes 90% free Last hour: 90% free');
});
