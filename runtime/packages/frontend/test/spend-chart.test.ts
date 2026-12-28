import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboard, SONNET, type Seed } from './insights-seed.ts';

const NOW = '2026-10-17T12:00:00.000Z';

const workload = (id: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, start: '2026-10-17T09:00:00.000Z', seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

const open = (seeds: Seed[], query = '', timeZone?: string): Promise<string> =>
  dashboard(seeds, timeZone, { clock: () => new Date(NOW) }).costPage(query);

const panelOf = (page: string, basis: 'billed' | 'list-price'): string =>
  page.match(new RegExp(`<svg[^>]*data-spend-panel="${basis}"[\\s\\S]*?</svg>`))?.[0] ?? '';

const columnsOf = (page: string, basis: 'billed' | 'list-price' = 'billed'): Record<string, number> =>
  Object.fromEntries([...panelOf(page, basis).matchAll(/data-column data-day="([^"]+)" data-value="([^"]+)"/g)].map(([, day, value]) => [day!, Number(value)]));

test('given a dispatch, revision, conflict resolution, manual workload, diagnosis and running workload that each cost something on one day, when the Cost tab is opened with Kind on Dispatch, then that day\'s column totals all six', async () => {
  const page = await open(
    [
      workload('dispatch', { cost: 1, diagnoses: ['unclear'] }),
      workload('revision', { cost: 2, kind: 'revision' }),
      workload('conflict', { cost: 4, kind: 'conflict-resolution' }),
      workload('manual', { cost: 8, dispatched: false }),
      workload('running', { cost: 16, running: true }),
    ],
    '?kind=dispatch',
  );

  assert.deepEqual(columnsOf(page), { '2026-10-17': 32 });
});

const axisTop = (page: string, basis: 'billed' | 'list-price'): number =>
  Math.max(...[...panelOf(page, basis).matchAll(/data-tick="spend" data-value="([^"]+)"/g)].map(([, value]) => Number(value)));

test('given billed and subscription workloads, and then only subscription ones, when the Cost tab is opened, then the first shows two panels with their own scales and the second no billed panel', async () => {
  const subscription = workload('subscription', { cost: 0, listPrice: 90 });

  const both = await open([workload('billed', { cost: 2 }), subscription]);
  const only = await open([subscription]);

  assert.deepEqual(columnsOf(both, 'billed'), { '2026-10-17': 2 });
  assert.deepEqual(columnsOf(both, 'list-price'), { '2026-10-17': 90 });
  assert.equal(axisTop(both, 'billed'), 2);
  assert.ok(axisTop(both, 'list-price') >= 90);
  assert.match(both, /different dollar scales/);
  assert.equal(panelOf(only, 'billed'), '');
  assert.deepEqual(columnsOf(only, 'list-price'), { '2026-10-17': 90 });
  assert.doesNotMatch(only, /different dollar scales/);
});

test('given only workloads the Kind filter leaves out and a repository chosen, when the Cost tab is opened, then the chart still counts the workloads of that repository alone', async () => {
  const page = await open(
    [workload('here', { cost: 1, dispatched: false }), workload('there', { cost: 2, dispatched: false, kind: 'revision' }), workload('other', { cost: 4, repository: 'site' })],
    '?repository=site&kind=revision',
  );

  assert.deepEqual(columnsOf(page), { '2026-10-17': 4 });
  assert.match(page, /data-empty/);
});

const current = (page: string): string[] =>
  [...page.matchAll(/<a[^>]*\sdata-range-preset="([^"]+)"[^>]*\saria-current="true"/g)].map(([, key]) => key!);

test('given workloads from today and from 40 days ago, when the Cost tab is opened with no range, then Automatic is listed first and current, its dates are shown and only today\'s workload is counted', async () => {
  const page = await open([workload('today', { cost: 1 }), workload('old', { cost: 7, start: '2026-09-07T09:00:00.000Z' })]);

  assert.equal(page.match(/data-range-preset="([^"]+)"/)?.[1], 'auto');
  assert.deepEqual(current(page), ['auto']);
  assert.match(page, /data-range-covered[^>]*>Sep 18 - Oct 17, 2026</);
  assert.deepEqual(columnsOf(page), { '2026-10-17': 1 });
  assert.deepEqual([...page.matchAll(/data-point data-run="([^"]+)"/g)].map(([, run]) => run), ['today']);
  assert.match(page, /data-metric="workloads">1</);
});

test('given a workload that started at 23:30 UTC and a display time zone ahead of UTC, when the Cost tab is opened, then its cost falls in the next day\'s column', async () => {
  const seeds = [workload('late', { start: '2026-10-15T23:30:00.000Z' })];

  assert.deepEqual(columnsOf(await open(seeds, '', 'Africa/Johannesburg')), { '2026-10-16': 1 });
  assert.deepEqual(columnsOf(await open(seeds)), { '2026-10-15': 1 });
});

const caveatsOf = (page: string): string =>
  [...page.matchAll(/data-spend-caveat[^>]*>([^<]*)</g)].map(([, text]) => text!).join(' | ');

test('given billed spend with an unconfirmed estimate and a pending workload, when the Cost tab is opened, then the billed panel says so beside its title', async () => {
  const page = await open([workload('unconfirmed', { cost: 2, unconfirmedEstimate: 0.5 }), workload('running', { cost: 1, running: true })]);

  assert.deepEqual(columnsOf(page), { '2026-10-17': 3.5 });
  assert.equal(caveatsOf(page), 'includes ~$0.50 unconfirmed estimate; 1 workload still being billed, estimates included');
  assert.equal(caveatsOf(await open([workload('settled')])), '');
});

test('given a subscription workload with an unpriced generation, when the Cost tab is opened, then the list-price panel is marked partial', async () => {
  const page = await open([workload('partial', { cost: 0, listPrice: 3, unpricedGeneration: true })]);

  assert.deepEqual(columnsOf(page, 'list-price'), { '2026-10-17': 3 });
  assert.equal(caveatsOf(page), 'partial: some generations have no list price');
});

test('given a range long enough for narrow columns, when the Cost tab is opened, then the last date label stays inside the chart', async () => {
  const page = await open([workload('today')], '?from=2026-07-01&to=2026-10-17');
  const widestHalfLabel = 18;

  const labels = [...panelOf(page, 'billed').matchAll(/<text x="([^"]+)"[^>]*data-day-label/g)].map(([, x]) => Number(x));

  assert.ok(Math.max(...labels) + widestHalfLabel <= 720, `labels at ${labels}`);
});
