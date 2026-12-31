import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Store, type BoxSample } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { openingTag, slice, textOf } from './html.ts';

const GIB = 1024 ** 3;

const sample = (usedGib: number, limitGib: number | null, sampledAt = '2026-10-17T12:00:00.000Z'): BoxSample => ({
  sampledAt,
  workloadMemory: { usedBytes: Math.round(usedGib * GIB), limitBytes: limitGib === null ? null : Math.round(limitGib * GIB) },
});

const boxTab = async (t: TestContext, ...samples: BoxSample[]): Promise<string> => {
  const store = Store.open(':memory:');
  t.after(() => store.close());
  for (const each of samples) store.box.recordSample(each);
  return (await appOver(store).request('/insights?tab=box')).text();
};

const readingOf = (page: string): string => textOf(slice(page, /<section[^>]*\sdata-box-memory[\s\S]*?<\/section>/));

const meterOf = (page: string): string => openingTag(slice(page, /<div[^>]*\srole="meter"[\s\S]*?<\/div>/));

test('given the latest sample has 4.7 GiB of a 6.1 GiB limit in use, when the Box tab is opened, then it reads 4.7 of 6.1 GiB with a meter and no filter', async (t) => {
  const page = await boxTab(t, sample(1, 6.1, '2026-10-17T11:59:00.000Z'), sample(4.7, 6.1));

  assert.equal(readingOf(page), 'Workload memory 4.7 of 6.1 GiB');
  assert.match(meterOf(page), /aria-valuenow="4\.7"[^>]*aria-valuemax="6\.1"/);
  assert.match(slice(page, /<a[^>]*\sdata-tab="box"[\s\S]*?<\/a>/), /aria-current="page"[\s\S]*>Box</);
  assert.doesNotMatch(page, /data-filters|data-range-preset|<select|<input/);
});

test('given no sample has been saved, when the Box tab is opened, then it says the box has not been sampled yet', async (t) => {
  const page = await boxTab(t);

  assert.match(textOf(page), /The box has not been sampled yet\./);
  assert.equal(meterOf(page), '');
  assert.doesNotMatch(page, /GiB/);
});

test('given workload memory has no shared limit, when the Box tab is opened, then it reads what is in use and draws no meter', async (t) => {
  const page = await boxTab(t, sample(4.7, null));

  assert.equal(readingOf(page), 'Workload memory 4.7 GiB, no shared limit');
  assert.equal(meterOf(page), '');
});
