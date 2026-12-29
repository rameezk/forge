import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slice, textOf } from './html.ts';
import { dashboard, SONNET, type Seed } from './insights-seed.ts';

const workload = (id: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

const several = (prefix: string, count: number, overrides: Partial<Seed> = {}): Seed[] =>
  Array.from({ length: count }, (_, index) => workload(`${prefix}${index}`, overrides));

const open = (seeds: Seed[], query = ''): Promise<string> => dashboard(seeds).costPage(query);

const panelsOf = (page: string): { worker: string; repository: string; basis: string; body: string }[] =>
  [...page.matchAll(/<figure[^>]*data-typical-panel data-worker="([^"]*)" data-repository="([^"]*)" data-cost-basis="([^"]*)"[^>]*>([\s\S]*?)<\/figure>/g)].map(
    ([, worker, repository, basis, body]) => ({ worker: worker!, repository: repository!, basis: basis!, body: body! }),
  );

const namesOf = (page: string): string[] => panelsOf(page).map(({ worker, repository, basis }) => `${worker}/${repository}/${basis}`);

test('given two pairs with 5 or more workloads and one with 4, when the Cost tab is opened, then the two larger pairs have panels, highest spend first, and the third has none', async () => {
  const page = await open([
    ...several('cheap', 6, { repository: 'site', cost: 1 }),
    ...several('dear', 5, { repository: 'forge', cost: 3 }),
    ...several('few', 4, { worker: 'refiner', cost: 100 }),
  ]);

  assert.deepEqual(namesOf(page), ['builder/forge/billed', 'builder/site/billed']);
  for (const { body } of panelsOf(page)) assert.match(body, /data-median[^>]*class="fill-series-1"/);
  assert.match(textOf(panelsOf(page)[0]!.body), /builder · forge.*Billed cost/);
});

const dotsOf = (body: string): [string, number][] => [...body.matchAll(/data-median data-day="([^"]+)" data-value="([^"]+)"/g)].map(([, day, value]) => [day!, Number(value)]);

const topOf = (body: string): number => Math.max(...[...body.matchAll(/data-tick="typical" data-value="([^"]+)"/g)].map(([, value]) => Number(value)));

test('given workloads costing $1, $2 and $9 on one day for one pair among 5 or more, when the Cost tab is opened, then that day has one dot at $2 on a scale of the panel\'s own starting at $0', async () => {
  const page = await open([
    ...[1, 2, 9].map((cost) => workload(`day${cost}`, { cost })),
    workload('earlier', { cost: 4, start: '2026-09-19T10:00:00.000Z' }),
    workload('earliest', { cost: 6, start: '2026-09-19T11:00:00.000Z' }),
    ...several('site', 5, { repository: 'site', cost: 40 }),
  ]);
  const [site, forge] = panelsOf(page);

  assert.deepEqual(dotsOf(forge!.body), [['2026-09-19', 5], ['2026-09-21', 2]]);
  assert.match(forge!.body, /data-tick="typical" data-value="0"/);
  assert.ok(topOf(forge!.body) >= 5 && topOf(forge!.body) < 10, `forge scale tops at ${topOf(forge!.body)}`);
  assert.ok(topOf(site!.body) >= 40);
  assert.match(textOf(forge!.body), /Sep 21 - median \$2\.00 of 3 workloads/);
});

test('given only workloads of pairs with fewer than 5, when the Cost tab is opened, then there is no panel and the chart says why', async () => {
  const page = await open(several('few', 4));

  assert.deepEqual(namesOf(page), []);
  assert.match(textOf(page), /No worker and repository pair has 5 workloads with a cost here\./);
  assert.doesNotMatch(page, /NaN|Invalid/);
});

test('given a pair with billed and subscription workloads, when the Cost tab is opened, then each basis has its own panel and no median mixes them', async () => {
  const page = await open([...several('billed', 3, { cost: 2 }), ...several('subscription', 2, { cost: 0, listPrice: 8 })]);

  assert.deepEqual(namesOf(page), ['builder/forge/list-price', 'builder/forge/billed']);
  assert.deepEqual(panelsOf(page).map(({ body }) => dotsOf(body)), [[['2026-09-21', 8]], [['2026-09-21', 2]]]);
  assert.match(textOf(panelsOf(page)[0]!.body), /List-price equivalent/);
});

test('given 5 manual workloads, which have no repository, when the Cost tab is opened without and then with manual workloads included, then only the second has their worker\'s panel', async () => {
  const seeds = several('manual', 5, { dispatched: false, worker: 'manual' });

  assert.deepEqual(namesOf(await open(seeds)), []);
  assert.deepEqual(namesOf(await open(seeds, '?manual=1')), ['manual//billed']);
});

const controlsOf = (markup: string): string[] => [...markup.matchAll(/<(?:select|input type="checkbox")\s[^>]*name="(kind|manual)"/g)].map(([, name]) => name!);

const KINDS: Seed[] = [...several('dispatch', 5, { cost: 1 }), ...several('revision', 6, { kind: 'revision', cost: 3 })];

test('given dispatches and revisions, when Kind is changed from Dispatch to Revision, then the typical cost chart and cohort table change and the spend chart does not', async () => {
  const [dispatch, revision] = await Promise.all([open(KINDS), open(KINDS, '?kind=revision')]);
  const spend = (page: string): string => slice(page, /<section[^>]*data-spend-chart[\s\S]*?<\/section>/);
  const counted = (page: string): string => slice(page, /data-metric="workloads">\d+/);

  assert.deepEqual([dispatch, revision].map((page) => panelsOf(page).map(({ body }) => dotsOf(body))), [[[['2026-09-21', 1]]], [[['2026-09-21', 3]]]]);
  assert.deepEqual([counted(dispatch), counted(revision)], ['data-metric="workloads">5', 'data-metric="workloads">6']);
  assert.notEqual(spend(dispatch), '');
  assert.match(spend(revision), /kind=revision&amp;per=week/);
  assert.equal(spend(revision).replaceAll('&amp;kind=revision', ''), spend(dispatch));
});

test('given the Cost tab, when it is opened, then Kind and Include manual workloads sit between the two charts, marked as applying to everything below, and belong to the filter form', async () => {
  for (const seeds of [KINDS, several('revision', 2, { kind: 'revision' })]) {
    const page = await open(seeds, '?worker=builder');
    const bar = slice(page, /<fieldset[^>]*data-below-filters[\s\S]*?<\/fieldset>/);
    const form = slice(page, /<form[^>]*data-filters[\s\S]*?<\/form>/);

    assert.deepEqual(controlsOf(bar), ['kind', 'manual']);
    assert.match(textOf(bar), /Applies to everything below/);
    assert.match(bar, /<option value="dispatch" selected>/);
    assert.deepEqual(controlsOf(form), []);
    const id = form.match(/<form[^>]*\sid="([^"]+)"/)?.[1];
    assert.equal([...bar.matchAll(new RegExp(`<(?:select|input|button)\\s[^>]*form="${id}"`, 'g'))].length, 3);
    assert.ok(page.indexOf('data-spend-chart') < page.indexOf('data-below-filters'));
    assert.ok(page.indexOf('data-below-filters') < page.indexOf(seeds === KINDS ? 'data-typical-cost' : 'data-empty'));
  }
  const delivery = await dashboard(KINDS).page();
  assert.deepEqual(controlsOf(slice(delivery, /<form[^>]*data-filters[\s\S]*?<\/form>/)), ['kind', 'manual']);
  assert.doesNotMatch(delivery, /data-below-filters/);
});

test('given workloads that have a cost, when the Cost tab is opened, then there is no dot per workload and no cohort legend', async () => {
  const page = await open(several('costed', 6));

  assert.equal(dotsOf(page).length, 1);
  assert.doesNotMatch(page, /data-point|data-legend|data-cost-chart|Cost over time/);
});

test('given 4 priced subscription workloads and one the catalog could not price, when the Cost tab is opened, then the unpriced one is not drawn at $0 and there is no panel', async () => {
  const page = await open([...several('priced', 4, { cost: 0, listPrice: 2 }), workload('unpriced', { cost: 0, listPrice: null })]);

  assert.deepEqual(namesOf(page), []);
  assert.match(page, /data-typical-empty/);
  assert.match(page, /data-metric="workloads">5</);
  assert.doesNotMatch(page, /NaN/);
});

test('given a panel, when the Cost tab is opened, then its plot is a labelled group so each dot\'s hover text stays reachable', async () => {
  const page = await open(several('labelled', 5));

  assert.match(panelsOf(page)[0]!.body, /<svg[^>]*role="group" aria-label="Billed cost per day for builder · forge"/);
});
