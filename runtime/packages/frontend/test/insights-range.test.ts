import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintHash } from '@forge/shared';
import { dashboard, SONNET, type Seed } from './insights-seed.ts';

const NOW = '2026-10-17T12:00:00.000Z';

const workload = (id: string, start: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, start, seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

const SPREAD = [workload('today', '2026-10-17T09:00:00.000Z'), workload('old', '2026-09-07T09:00:00.000Z')];

const open = (seeds: Seed[], query: string, timeZone?: string): Promise<string> =>
  dashboard(seeds, timeZone, { clock: () => new Date(NOW) }).page(query);

const counted = (page: string): string =>
  page.match(new RegExp(`data-cohort="${fingerprintHash(SONNET)}"[\\s\\S]*?data-metric="workloads">([^<]*)<`))?.[1] ?? '0';

const current = (page: string): string[] =>
  [...page.matchAll(/<a[^>]*\sdata-range-preset="([^"]+)"[^>]*\saria-current="true"/g)].map(([, key]) => key!);

test('given a workload from today and one from 40 days ago, when Last 30 days is chosen on Delivery, then only today\'s is counted and the button is current', async () => {
  const page = await open(SPREAD, '?range=30d');

  assert.equal(counted(page), '1');
  assert.deepEqual(current(page), ['30d']);
});

const linksOf = (page: string): Record<string, string> =>
  Object.fromEntries([...page.matchAll(/<a href="([^"]*)"[^>]*\sdata-range-preset="([^"]+)"/g)].map(([, href, key]) => [key!, href!.replaceAll('&amp;', '&')]));

const paramsOf = (href: string): Record<string, string> => Object.fromEntries(new URL(href, 'http://forge').searchParams);

test('given a bare tab, when it is opened, then it covers all time and Any time is current', async () => {
  const page = await open(SPREAD, '');

  assert.equal(counted(page), '2');
  assert.deepEqual(current(page), ['any']);
});

test('given a tab with other filters and typed dates, when its range buttons are read, then each keeps the filters and drops the dates', async () => {
  const links = linksOf(await open(SPREAD, '?tab=cost&kind=all&worker=builder&repository=forge&manual=1&from=2026-09-01&to=2026-09-30'));

  assert.deepEqual(Object.keys(links), ['auto', 'any', 'today', 'yesterday', '7d', '30d', 'month']);
  for (const [range, href] of Object.entries(links)) {
    assert.deepEqual(paramsOf(href), { tab: 'cost', kind: 'all', worker: 'builder', repository: 'forge', manual: '1', range }, range);
  }
});

test('given a range button is current, when From and To dates are applied, then the tab covers those dates and no button is current', async () => {
  const page = await open(SPREAD, '?range=30d&from=2026-09-01&to=2026-09-30');

  assert.equal(counted(page), '1');
  assert.deepEqual(current(page), []);
});

const tabLink = (page: string, tab: string): string =>
  (page.match(new RegExp(`<a href="([^"]*)" data-tab="${tab}"`))?.[1] ?? 'missing').replaceAll('&amp;', '&').replace('/insights', '');

test('given Last 7 days and a repository chosen on Delivery, when another tab is opened from the tab bar, then it shows the same days and repository', async () => {
  const { page } = dashboard(
    [workload('recent', '2026-10-11T09:00:00.000Z'), workload('earlier', '2026-10-10T09:00:00.000Z'), workload('site', '2026-10-11T09:00:00.000Z', { repository: 'site' })],
    undefined,
    { clock: () => new Date(NOW) },
  );
  const delivery = await page('?range=7d&repository=forge');

  for (const tab of ['cost', 'failures', 'risk', 'size']) {
    const link = tabLink(delivery, tab);
    assert.deepEqual(paramsOf(link), { tab, range: '7d', repository: 'forge' }, tab);
    assert.deepEqual(current(await page(link)), ['7d'], tab);
  }
  assert.equal(counted(await page(tabLink(delivery, 'cost'))), '1');
});

test('given a range button is current, when a tab\'s filter form is applied, then the form carries the range', async () => {
  for (const tab of ['delivery', 'cost', 'failures', 'risk', 'size']) {
    const page = await open(SPREAD, `?tab=${tab}&range=7d`);

    assert.match(page.match(/<form[^>]*\sdata-filters[\s\S]*?<\/form>/)?.[0] ?? 'missing', /<input type="hidden" name="range" value="7d" \/>/, tab);
  }
});

test('given pull requests closed today and 40 days ago, when Last 30 days is chosen on Size, then only today\'s is listed', async () => {
  const page = await open(
    [workload('today', '2026-10-17T09:00:00.000Z', { size: { number: 1, reviewable: 10, closedAt: '2026-10-17T10:00:00.000Z' } }), workload('old', '2026-09-07T09:00:00.000Z', { size: { number: 2, reviewable: 10, closedAt: '2026-09-07T10:00:00.000Z' } })],
    '?tab=size&range=30d',
  );

  assert.deepEqual([...page.matchAll(/data-largest data-pr="([^"]+)"/g)].map(([, name]) => name), ['forge#1']);
});

test('given a workload started at 22:30 UTC the day before and a display time zone two hours ahead, when Today is chosen, then it is counted', async () => {
  const late = [workload('late', '2026-10-16T22:30:00.000Z')];

  assert.equal(counted(await open(late, '?range=today', 'Africa/Johannesburg')), '1');
  assert.equal(counted(await open(late, '?range=today')), '0');
});
