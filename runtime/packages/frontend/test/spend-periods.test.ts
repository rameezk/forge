import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutNarrowCharts } from './html.ts';
import { dashboard, SONNET, type Seed } from './insights-seed.ts';

const NOW = '2026-10-17T12:00:00.000Z';

const workload = (id: string, start: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, start, seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

const open = async (seeds: Seed[], query = '', timeZone?: string): Promise<string> =>
  withoutNarrowCharts(await dashboard(seeds, timeZone, { clock: () => new Date(NOW) }).costPage(query));

const columnsOf = (page: string): Record<string, number> =>
  Object.fromEntries([...page.matchAll(/data-column data-day="([^"]+)" data-value="([^"]+)"/g)].map(([, day, value]) => [day!, Number(value)]));

const titleOf = (page: string): string => page.match(/data-spend-chart[\s\S]*?<h2[^>]*>([^<]*)<\/h2>/)?.[1] ?? '';

const soFarOf = (page: string): string[] => [...page.matchAll(/data-so-far="([^"]+)"[^>]*>so far</g)].map(([, start]) => start!);

const coveredOf = (page: string): string => page.match(/data-range-covered[^>]*>([^<]*)</)?.[1] ?? '';

const MONTHLY = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((month) => workload(month, `${month}-15T09:00:00.000Z`));

test('given Automatic and a workload in each of 13 months, when Month is chosen, then the tab covers 12 months in monthly columns and the current month is marked so far', async () => {
  const page = await open(MONTHLY, '?per=month');

  assert.equal(titleOf(page), 'Spend per month');
  assert.equal(coveredOf(page), 'Nov 1, 2025 - Oct 17, 2026');
  assert.deepEqual(Object.keys(columnsOf(page)), ['2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01']);
  assert.match(page, /data-metric="workloads">12</);
  assert.deepEqual(soFarOf(page), ['2026-10-01']);
});

test('given one workload on a Sunday and one on the next day, when Week is chosen, then they fall in different columns', async () => {
  const page = await open([workload('sunday', '2026-10-11T09:00:00.000Z'), workload('monday', '2026-10-12T09:00:00.000Z', { cost: 2 })], '?per=week');

  assert.equal(titleOf(page), 'Spend per week');
  assert.deepEqual(columnsOf(page), { '2026-10-05': 1, '2026-10-12': 2 });
  assert.deepEqual(soFarOf(page), ['2026-10-12']);
});

test('given Automatic, when Week is chosen, then the tab covers 26 weeks counting the current one', async () => {
  const page = await open([workload('first', '2026-04-20T09:00:00.000Z'), workload('before', '2026-04-19T09:00:00.000Z')], '?per=week');

  assert.equal(coveredOf(page), 'Apr 20 - Oct 17, 2026');
  assert.deepEqual(columnsOf(page), { '2026-04-20': 1 });
});

test('given a workload late on a Sunday UTC and a display time zone ahead of UTC, when weekly and monthly columns are chosen, then it falls in the next week and month', async () => {
  const late = [workload('late', '2026-08-30T23:30:00.000Z'), workload('later', '2026-08-31T23:30:00.000Z', { cost: 2 })];

  assert.deepEqual(columnsOf(await open(late, '?per=week', 'Africa/Johannesburg')), { '2026-08-31': 3 });
  assert.deepEqual(columnsOf(await open(late, '?per=week')), { '2026-08-24': 1, '2026-08-31': 2 });
  assert.deepEqual(columnsOf(await open(late, '?per=month', 'Africa/Johannesburg')), { '2026-08-01': 1, '2026-09-01': 2 });
});

const SIXTY_DAYS = 'from=2026-08-19&to=2026-10-17';

const IN_SIXTY = [workload('before', '2026-08-18T09:00:00.000Z'), workload('first', '2026-08-19T09:00:00.000Z'), workload('second', '2026-08-20T09:00:00.000Z', { cost: 2 }), workload('last', '2026-10-17T09:00:00.000Z', { cost: 4 })];

test('given a picked range of 60 days, when the Cost tab is opened with no column size and then with Day, then the first shows weekly columns and the second daily ones over the same days', async () => {
  const fitted = await open(IN_SIXTY, `?${SIXTY_DAYS}`);
  const daily = await open(IN_SIXTY, `?${SIXTY_DAYS}&per=day`);

  assert.equal(titleOf(fitted), 'Spend per week');
  assert.deepEqual(columnsOf(fitted), { '2026-08-17': 3, '2026-10-12': 4 });
  assert.equal(titleOf(daily), 'Spend per day');
  assert.deepEqual(columnsOf(daily), { '2026-08-19': 1, '2026-08-20': 2, '2026-10-17': 4 });
});

test('given picked dates and no column size, when they span 31, 32, 182 and 183 days, then the columns are daily, weekly, weekly and monthly', async () => {
  const titleFrom = async (from: string): Promise<string> => titleOf(await open([workload('today', '2026-10-17T09:00:00.000Z')], `?from=${from}&to=2026-10-17`));

  assert.deepEqual(await Promise.all(['2026-09-17', '2026-09-16', '2026-04-19', '2026-04-18'].map(titleFrom)), ['Spend per day', 'Spend per week', 'Spend per week', 'Spend per month']);
});

test('given Any time and a first workload 400 days ago, when the Cost tab is opened with no column size, then the columns are monthly', async () => {
  const page = await open([workload('old', '2025-09-12T09:00:00.000Z'), workload('today', '2026-10-17T09:00:00.000Z')], '?range=any');

  assert.equal(titleOf(page), 'Spend per month');
  assert.deepEqual(columnsOf(page), { '2025-09-01': 1, '2026-10-01': 1 });
});

const switchOf = (page: string): { label: string; params: Record<string, string>; current: boolean }[] =>
  [...(page.match(/<div[^>]*data-period-control[\s\S]*?<\/div>/)?.[0] ?? '').matchAll(/<a href="([^"]*)"( aria-current="true")?[^>]*>([^<]*)<\/a>/g)].map(([, href, current, label]) => ({
    label: label!,
    params: Object.fromEntries(new URL(href!.replaceAll('&amp;', '&'), 'http://forge').searchParams),
    current: current !== undefined,
  }));

const currentOf = (page: string): string[] => switchOf(page).filter(({ current }) => current).map(({ label }) => label);

test('given a bare Cost tab, when it is opened, then the switch offers Day, Week and Month with Day current', async () => {
  const page = await open([workload('today', '2026-10-17T09:00:00.000Z')]);

  assert.deepEqual(switchOf(page).map(({ label }) => label), ['Day', 'Week', 'Month']);
  assert.deepEqual(currentOf(page), ['Day']);
  assert.equal(titleOf(page), 'Spend per day');
});

test('given typed dates, a range button and other filters, when the switch is read, then each choice keeps them and the fitted size is current', async () => {
  const typed = await open(IN_SIXTY, `?repository=forge&kind=all&manual=1&${SIXTY_DAYS}`);
  const button = await open(IN_SIXTY, '?range=7d');

  assert.deepEqual(currentOf(typed), ['Week']);
  assert.deepEqual(switchOf(typed).map(({ params }) => params), ['day', 'week', 'month'].map((per) => ({ tab: 'cost', kind: 'all', repository: 'forge', manual: '1', from: '2026-08-19', to: '2026-10-17', per })));
  assert.deepEqual(switchOf(button).map(({ params }) => params), ['day', 'week', 'month'].map((per) => ({ tab: 'cost', range: '7d', per })));
});

test('given Week chosen, when the range buttons, tabs and filter form are read, then each carries the choice', async () => {
  const page = await open(IN_SIXTY, '?per=week');
  const hrefsOf = (attribute: string): string[] => [...page.matchAll(new RegExp(`<a href="([^"]*)"[^>]*\\s${attribute}=`, 'g'))].map(([, href]) => href!);

  for (const href of [...hrefsOf('data-range-preset'), ...hrefsOf('data-tab')]) assert.match(href, /per=week/);
  assert.match(page.match(/<form[^>]*\sdata-filters[\s\S]*?<\/form>/)?.[0] ?? '', /<input type="hidden" name="per" value="week" \/>/);
});

test('given no spend in the 30 days Day covers, when the Cost tab is opened, then the switch is still offered so a longer range can be chosen', async () => {
  const page = await open([workload('old', '2026-05-01T09:00:00.000Z')]);

  assert.deepEqual(switchOf(page).map(({ label }) => label), ['Day', 'Week', 'Month']);
  assert.match(page, /data-spend-empty/);
  assert.deepEqual(columnsOf(page), {});
});

test('given weekly columns ending in the middle of a week, when the date labels are read, then they are Mondays and the current week\'s label and so far mark sit under its column', async () => {
  const page = await open([workload('today', '2026-10-17T09:00:00.000Z')], '?per=week');
  const labels = [...page.matchAll(/<text x="([^"]+)"[^>]*data-day-label>([^<]*)</g)].map(([, x, label]) => ({ x: Number(x), label }));
  const columnCenter = [...page.matchAll(/<rect data-segment="[^"]+" data-value="[^"]+" x="([^"]+)" y="[^"]+" width="([^"]+)"/g)].map(([, x, width]) => Number(x) + Number(width) / 2)[0]!;
  const soFarAt = Number(page.match(/<text x="([^"]+)"[^>]*data-so-far/)?.[1]);

  assert.deepEqual(labels.slice(0, 2).map(({ label }) => label), ['Oct 12', 'Sep 14']);
  assert.ok(Math.abs(labels[0]!.x - columnCenter) < 0.01, `label at ${labels[0]!.x}, column at ${columnCenter}`);
  assert.ok(Math.abs(soFarAt - columnCenter) < 0.01, `so far at ${soFarAt}, column at ${columnCenter}`);
});
