import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboard, openSpend as open, SPEND_NOW, spendWorkload as workload, type Seed } from './insights-seed.ts';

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
  const page = await open([workload('today')], '?from=2026-07-01&to=2026-10-17&per=day');
  const widestHalfLabel = 18;

  const labels = [...panelOf(page, 'billed').matchAll(/<text x="([^"]+)"[^>]*data-day-label/g)].map(([, x]) => Number(x));

  assert.ok(Math.max(...labels) + widestHalfLabel <= 720, `labels at ${labels}`);
});

const segmentsOf = (page: string, day: string): Record<string, number> => {
  const column = panelOf(page, 'billed').match(new RegExp(`<g data-column data-day="${day}"[\\s\\S]*?</g>`))?.[0] ?? '';
  return Object.fromEntries([...column.matchAll(/data-segment="([^"]+)" data-value="([^"]+)"/g)].map(([, result, value]) => [result!, Number(value)]));
};

test('given workloads on one day whose pull requests are merged, open and closed, and a failed dispatch with no pull request, when the Cost tab is opened, then the column shows the first as merged, the second as still open and the other two together as nothing merged', async () => {
  const page = await open([
    workload('merged', { cost: 1, number: 11, pullRequest: { state: 'merged', rework: 0 } }),
    workload('open', { cost: 2, number: 12, pullRequest: { state: 'open', rework: 0 } }),
    workload('closed', { cost: 4, number: 13, pullRequest: { state: 'closed', rework: 0 } }),
    workload('failed', { cost: 8 }),
  ]);

  assert.deepEqual(segmentsOf(page, '2026-10-17'), { merged: 1, open: 2, nothing: 12 });
  assert.deepEqual(columnsOf(page), { '2026-10-17': 15 });
  assert.deepEqual(
    [...page.matchAll(/data-spend-legend-entry="([^"]+)"[^>]*>[\s\S]*?<\/span>([^<]+)</g)].map(([, result, label]) => [result, label]),
    [['merged', 'Merged'], ['open', 'Still open'], ['nothing', 'Nothing merged']],
  );
});

test('given a revision and a conflict resolution on pull requests opened before the covered days, one since merged and one still open, when the Cost tab is opened, then the revision counts as merged and the conflict resolution as still open', async () => {
  const before = '2026-08-01T09:00:00.000Z';

  const page = await open([
    workload('dispatch-merged', { cost: 100, start: before, number: 11, pullRequest: { state: 'merged', rework: 1 } }),
    workload('dispatch-open', { cost: 100, start: before, number: 12, pullRequest: { state: 'open', rework: 0 } }),
    workload('revision', { cost: 1, kind: 'revision', number: 11 }),
    workload('conflict', { cost: 2, kind: 'conflict-resolution', number: 12, failed: true }),
  ]);

  assert.deepEqual(segmentsOf(page, '2026-10-17'), { merged: 1, open: 2 });
});

const hoverOf = (page: string, day: string): string =>
  panelOf(page, 'billed').match(new RegExp(`<g data-column data-day="${day}"[^>]*>\\s*<title>([^<]*)</title>`))?.[1] ?? '';

test('given a column with all three groups, and one with only one, when its hover text is read, then it gives the date, the total and each group\'s amount', async () => {
  const page = await open([
    workload('merged', { cost: 1, number: 11, pullRequest: { state: 'merged', rework: 0 } }),
    workload('open', { cost: 2, number: 12, pullRequest: { state: 'open', rework: 0 } }),
    workload('failed', { cost: 4, unconfirmedEstimate: 0.5 }),
    workload('earlier', { cost: 8, start: '2026-10-16T09:00:00.000Z' }),
  ]);

  assert.equal(hoverOf(page, '2026-10-17'), 'Oct 17 - $7.50 (of which ~$0.50 unconfirmed estimate): merged $1.00, still open $2.00, nothing merged $4.50');
  assert.equal(hoverOf(page, '2026-10-16'), 'Oct 16 - $8.00: merged $0.00, still open $0.00, nothing merged $8.00');
});

const followColumn = async (seeds: Seed[], query: string, day: string): Promise<string[]> => {
  const { app, costPage } = dashboard(seeds, undefined, { clock: () => new Date(SPEND_NOW) });
  const href = panelOf(await costPage(query), 'billed').match(new RegExp(`<a href="([^"]+)"[^>]*>\\s*<g data-column data-day="${day}"`))?.[1];
  assert.ok(href, `no link on the column of ${day}`);
  const list = await (await app.request(href.replaceAll('&amp;', '&'))).text();
  return [...list.matchAll(/<tr [^>]*data-run="([^"]+)"/g)].map(([, run]) => run!).sort();
};

const at = (id: string, start: string, overrides: Partial<Seed> = {}): Seed => workload(id, { start, ...overrides });

test('given a worker and a repository filter with weekly columns, when a column\'s link is followed, then the Workloads page lists that worker\'s workloads in that repository from Monday to Sunday of that week', async () => {
  const shown = await followColumn(
    [
      at('sunday-before', '2026-10-04T23:59:00.000Z'),
      at('monday', '2026-10-05T00:00:00.000Z'),
      at('sunday', '2026-10-11T23:59:00.000Z', { listPrice: 3, cost: 0 }),
      at('monday-after', '2026-10-12T00:00:00.000Z'),
      at('other-worker', '2026-10-07T09:00:00.000Z', { worker: 'refiner' }),
      at('other-repository', '2026-10-07T09:00:00.000Z', { repository: 'site' }),
    ],
    '?per=week&worker=builder&repository=forge',
    '2026-10-05',
  );

  assert.deepEqual(shown, ['monday', 'sunday']);
});

const namesOf = (page: string, basis: 'billed' | 'list-price' = 'billed'): string[] =>
  [...panelOf(page, basis).matchAll(/<a href="[^"]*" aria-label="([^"]*)"/g)].map(([, name]) => name!);

test('given daily, weekly and monthly columns, when a column\'s link is named, then the name gives its date, whether it is still running, its total and which panel it is in', async () => {
  const seeds = [workload('billed', { cost: 2 }), workload('subscription', { cost: 0, listPrice: 90 })];

  assert.deepEqual(namesOf(await open(seeds)), ['Oct 17: $2.00 billed']);
  assert.deepEqual(namesOf(await open(seeds), 'list-price'), ['Oct 17: $90.00 list-price equivalent']);
  assert.deepEqual(namesOf(await open(seeds, '?per=week')), ['Week of Oct 12 (so far): $2.00 billed']);
  assert.deepEqual(namesOf(await open(seeds, '?per=month')), ['Oct 2026 (so far): $2.00 billed']);
});

test('given picked dates that cut a week at both ends, when its column\'s link is followed, then the Workloads page lists only the workloads the column counts', async () => {
  const shown = await followColumn(
    ['05', '07', '09', '11'].map((day) => at(`on-${day}`, `2026-10-${day}T09:00:00.000Z`)),
    '?per=week&from=2026-10-07&to=2026-10-09',
    '2026-10-05',
  );

  assert.deepEqual(shown, ['on-07', 'on-09']);
});

test('given daily and monthly columns, when a column\'s link is followed, then the Workloads page lists only that day\'s or that month\'s workloads', async () => {
  const seeds = [
    at('september', '2026-09-30T23:59:00.000Z'),
    at('first', '2026-10-01T00:00:00.000Z'),
    at('before', '2026-10-14T23:59:00.000Z'),
    at('day-start', '2026-10-15T00:00:00.000Z'),
    at('day-end', '2026-10-15T23:59:00.000Z'),
    at('after', '2026-10-16T00:00:00.000Z'),
  ];

  assert.deepEqual(await followColumn(seeds, '', '2026-10-15'), ['day-end', 'day-start']);
  assert.deepEqual(await followColumn(seeds, '?per=month', '2026-10-01'), ['after', 'before', 'day-end', 'day-start', 'first']);
});

test('given the current week, when its column\'s link is followed, then it runs to Sunday under Automatic and stops at a picked end date or at yesterday', async () => {
  const seeds = [at('on-16', '2026-10-16T09:00:00.000Z'), at('on-17', '2026-10-17T09:00:00.000Z'), at('on-18', '2026-10-18T09:00:00.000Z')];

  assert.deepEqual(await followColumn(seeds, '?per=week', '2026-10-12'), ['on-16', 'on-17', 'on-18']);
  assert.deepEqual(await followColumn(seeds, '?per=week&from=2026-10-12&to=2026-10-17', '2026-10-12'), ['on-16', 'on-17']);
  assert.deepEqual(await followColumn(seeds, '?per=week&range=yesterday', '2026-10-12'), ['on-16']);
});
