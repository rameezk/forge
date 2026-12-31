import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartsIn, slice, textOf, oneWidthPerChart } from './html.ts';
import { fingerprintHash } from '@forge/shared';
import { dashboard, GLM, SONNET, type Seed } from './insights-seed.ts';

const workload = (id: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

const several = (prefix: string, count: number, overrides: Partial<Seed> = {}): Seed[] =>
  Array.from({ length: count }, (_, index) => workload(`${prefix}${index}`, overrides));

const open = async (seeds: Seed[], query = ''): Promise<string> => oneWidthPerChart(await dashboard(seeds).costPage(query));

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

const onDay = (prefix: string, count: number, day: string, overrides: Partial<Seed> = {}): Seed[] => several(prefix, count, { start: `${day}T10:00:00.000Z`, ...overrides });

test('given a typical cost panel, when the Cost tab is opened, then the note above the panels says a triangle links to the latest change\'s cohort', async () => {
  const page = await open(several('noted', 5));

  assert.match(textOf(page), /A triangle on the axis marks other config changes and links to the latest one's cohort\./);
});

const stepsOf = (body: string) =>
  [...body.matchAll(/<g data-step="([^"]*)"([^>]*)>([\s\S]*?)<\/g>/g)].map(([, config, attributes, inner]) => ({
    config: config!,
    median: attributes!.match(/data-step-median="([^"]+)"/)?.[1],
    change: attributes!.match(/data-step-change="([^"]+)"/)?.[1],
    title: textOf(slice(inner!, /<title>[\s\S]*?<\/title>/)),
    label: textOf(slice(inner!, /<text[\s\S]*<\/text>/)).replace(/\s+/g, ' ').trim(),
    inner: inner!,
  }));

const OPUS = { ...SONNET, model: 'anthropic/claude-opus-5.5' };

test('given 5 workloads on one model and then 5 on another, when the Cost tab is opened, then there are two steps and the second gives its median and the change from the first', async () => {
  const page = await open([...onDay('sonnet', 5, '2026-09-01', { cost: 4 }), ...onDay('opus', 5, '2026-09-15', { cost: 3, fingerprint: OPUS })]);
  const [panel] = panelsOf(page);
  const steps = stepsOf(panel!.body);

  assert.deepEqual(steps.map(({ config, median, change }) => [config, median, change]), [['sonnet-5.5 · high', '4', undefined], ['opus-5.5 · high', '3', '-25']]);
  assert.deepEqual(steps.map(({ label }) => label), ['sonnet-5.5 · high $4.00', 'opus-5.5 · high $3.00 -25%']);
  for (const { inner } of steps) {
    assert.match(inner, /data-step-start[^>]*stroke-dasharray/);
    assert.match(inner, /data-step-bar[^>]*stroke-series-1/);
  }
});

const labelX = (step: { inner: string }): number => Number(step.inner.match(/<text x="([^"]+)"/)?.[1]);
const startX = (step: { inner: string }): number => Number(step.inner.match(/data-step-start x1="([^"]+)"/)![1]);

test('given a long step and a new one covering the last few days of 26 weeks, when the Cost tab is opened, then the newest label shows in full and the labels that do not fit are left to the hover text', async () => {
  const seeds = (second: string): Seed[] => [
    ...onDay('long', 5, '2026-04-10'),
    ...onDay('middle', 5, second, { cost: 2, fingerprint: OPUS }),
    ...onDay('newest', 5, '2026-09-26', { cost: 3, fingerprint: GLM }),
    ...onDay('beside', 5, '2026-04-10', { repository: 'site', cost: 0.1 }),
  ];
  for (const second of ['2026-09-15', '2026-07-20']) {
    const [long, middle, newest] = stepsOf(panelsOf(await open(seeds(second), '?per=week'))[0]!.body);

    assert.deepEqual([long!.label, middle!.label, newest!.label], ['sonnet-5.5 · high $1.00', '', 'glm-5 · default $3.00 +50%'], second);
    assert.match(middle!.title, /^opus-5\.5 · high - median \$2\.00, \+100% from \$1\.00/);
    assert.ok(labelX(newest!) < startX(newest!), 'the newest label reaches back from its narrow step');
    assert.ok(labelX(newest!) + 'glm-5 · default'.length * 6 <= 350, 'the newest label stays inside the chart');
    assert.ok(labelX(long!) + 'sonnet-5.5 · high'.length * 6 <= labelX(newest!), 'no label overlaps the newest');
  }
});

test('given a change of harness, provider or reasoning effort, when the Cost tab is opened, then each starts a step, and a change of harness version or a run without a fingerprint does not', async () => {
  const stepsAfter = async (second: Partial<Seed>): Promise<number> =>
    stepsOf(panelsOf(await open([...onDay('before', 5, '2026-09-01'), ...onDay('after', 5, '2026-09-15', second)]))[0]!.body).length;

  assert.equal(await stepsAfter({ fingerprint: { ...SONNET, harness: 'claude-code' } }), 2);
  assert.equal(await stepsAfter({ fingerprint: { ...SONNET, provider: 'anthropic' } }), 2);
  assert.equal(await stepsAfter({ fingerprint: { ...SONNET, reasoningEffort: 'low' } }), 2);
  assert.equal(await stepsAfter({ fingerprint: { ...SONNET, harnessVersion: '2.0.0', promptTemplate: '9b1e77aa' } }), 1);
  const unfingerprinted = await open([
    ...onDay('before', 5, '2026-09-01', { fingerprint: { ...SONNET, reasoningEffort: null, provider: 'anthropic' } }),
    { id: 'setup', start: '2026-09-02T10:00:00.000Z', seconds: 60, cost: 1, toolCalls: 1, retries: 0 },
  ]);
  assert.equal(stepsOf(panelsOf(unfingerprinted)[0]!.body).length, 1);
});

test('given a step of 3 workloads between two larger ones, when the Cost tab is opened, then it has only dots and the next change is measured from the step before it', async () => {
  const page = await open([
    ...onDay('first', 5, '2026-09-01', { cost: 4 }),
    ...onDay('few', 3, '2026-09-08', { cost: 9, fingerprint: GLM }),
    ...onDay('next', 5, '2026-09-15', { cost: 5, fingerprint: OPUS }),
  ]);
  const { body } = panelsOf(page)[0]!;
  const [, few, next] = stepsOf(body);

  assert.deepEqual([few!.median, few!.change, few!.label], [undefined, undefined, '']);
  assert.doesNotMatch(few!.inner, /data-step-bar|data-step-middle|%/);
  assert.match(few!.inner, /data-step-start/);
  assert.match(few!.title, /^glm-5 · default - 3 workloads/);
  assert.deepEqual(dotsOf(body).map(([, cost]) => cost), [4, 9, 5]);
  assert.equal(next!.change, '25');
});

test('given a step costing $1, $2, $3, $4 and $20, when the Cost tab is opened, then it shades $2 to $4 around a bar at $3, on a scale that holds them', async () => {
  const page = await open([1, 2, 3, 4, 20].map((cost) => workload(`spread${cost}`, { cost, start: `2026-09-0${cost === 20 ? 5 : cost}T10:00:00.000Z` })));
  const [step] = stepsOf(panelsOf(page)[0]!.body);

  assert.equal(step!.median, '3');
  assert.match(step!.inner, /data-step-middle data-low="2" data-high="4"/);
  assert.match(step!.title, /middle half \$2\.00 to \$4\.00/);
});

test('given two configs that both ran on the only day shown, when the Cost tab is opened, then their steps sit side by side with each dot inside its own', async () => {
  const page = await open([...onDay('morning', 5, '2026-09-28'), ...several('evening', 5, { start: '2026-09-28T11:00:00.000Z', fingerprint: OPUS })], '?from=2026-09-28&to=2026-09-28');
  const { body } = panelsOf(page)[0]!;
  const [morning, evening] = stepsOf(body);
  const [first, second] = [...body.matchAll(/data-median[^>]*translate\(([\d.]+) /g)].map(([, x]) => Number(x));

  assert.ok(startX(morning!) < first! && first! < startX(evening!) && startX(evening!) < second!);
});

const trianglesOf = (body: string) =>
  [...body.matchAll(/<a href="([^"]*)" data-config-change data-day="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, day, inner]) => ({
    href: href!,
    day: day!,
    title: textOf(slice(inner!, /<title>[\s\S]*?<\/title>/)),
    x: Number(inner!.match(/<path d="M([\d.]+) /)?.[1]),
  }));

const NEWER = { ...SONNET, harnessVersion: '2.0.0' };

test('given workloads on one harness version and then a newer one, when the Cost tab is opened, then the step continues and a triangle on that day names harness version', async () => {
  const page = await open([...onDay('before', 5, '2026-09-01'), ...onDay('after', 5, '2026-09-15', { fingerprint: NEWER })]);
  const { body } = panelsOf(page)[0]!;

  assert.equal(stepsOf(body).length, 1);
  assert.deepEqual(trianglesOf(body).map(({ day, title }) => [day, title]), [['2026-09-15', 'Sep 15 - Harness version changed']]);
});

test('given a triangle on a panel, when its link is followed, then the new cohort\'s page opens', async () => {
  const { app, costPage } = dashboard([...onDay('before', 5, '2026-09-01'), ...onDay('after', 5, '2026-09-15', { fingerprint: NEWER })]);
  const [triangle] = trianglesOf(panelsOf(oneWidthPerChart(await costPage()))[0]!.body);

  const cohort = await app.request(triangle!.href);

  assert.equal(cohort.status, 200);
  assert.match(await cohort.text(), new RegExp(`data-cohort-hash>${fingerprintHash(NEWER)}<`));
});

test('given a new cohort that differs in both skill files and repository instructions, when the Cost tab is opened, then one triangle names both', async () => {
  const page = await open([
    ...onDay('before', 5, '2026-09-01', { fingerprint: { ...SONNET, instructions: 'old' } }),
    ...onDay('after', 5, '2026-09-15', { fingerprint: { ...SONNET, skills: 'k2', instructions: 'new' } }),
  ]);

  assert.deepEqual(trianglesOf(panelsOf(page)[0]!.body).map(({ title }) => title), ['Sep 15 - Skill files and Repository instructions changed']);
});

test('given a change of model or reasoning effort alone, when the Cost tab is opened, then there is no triangle', async () => {
  const page = await open([
    ...onDay('first', 5, '2026-09-01'),
    ...onDay('effort', 5, '2026-09-08', { fingerprint: { ...SONNET, reasoningEffort: 'low' } }),
    ...onDay('model', 5, '2026-09-15', { fingerprint: OPUS }),
  ]);

  assert.deepEqual(trianglesOf(panelsOf(page)[0]!.body), []);
});

test('given a return to an earlier cohort, when the Cost tab is opened, then only the day each cohort first ran has a triangle', async () => {
  const page = await open([...onDay('first', 5, '2026-09-01'), ...onDay('newer', 1, '2026-09-08', { fingerprint: NEWER }), ...onDay('back', 1, '2026-09-15')]);

  assert.deepEqual(trianglesOf(panelsOf(page)[0]!.body).map(({ day }) => day), ['2026-09-08']);
});

test('given dispatches and revisions whose prompts always differ, when the Cost tab is opened with Kind on All, then each is compared only with its own kind', async () => {
  const revising = { ...SONNET, promptTemplate: 'aaaa0000' };
  const page = await open(
    [
      ...onDay('dispatch', 5, '2026-09-01'),
      ...onDay('revision', 1, '2026-09-02', { kind: 'revision', fingerprint: revising }),
      ...onDay('later', 1, '2026-09-03'),
      ...onDay('revised', 1, '2026-09-15', { kind: 'revision', fingerprint: { ...revising, harnessVersion: '2.0.0' } }),
    ],
    '?kind=all',
  );

  assert.deepEqual(trianglesOf(panelsOf(page)[0]!.body).map(({ day, title }) => [day, title]), [['2026-09-15', 'Sep 15 - Harness version changed']]);
});

test('given three new cohorts that first ran on one day, when the Cost tab is opened over 30 days, then that day has one triangle that links to the latest and names everything that changed', async () => {
  const skills = { ...NEWER, skills: 'k2' };
  const prompted = { ...skills, systemPrompt: 's2' };
  const page = await open(
    [
      ...onDay('before', 5, '2026-09-01'),
      ...onDay('first', 1, '2026-09-18', { fingerprint: NEWER }),
      ...several('second', 1, { start: '2026-09-18T11:00:00.000Z', fingerprint: skills }),
      ...several('third', 1, { start: '2026-09-18T12:00:00.000Z', fingerprint: prompted }),
    ],
    '?from=2026-08-30&to=2026-09-28',
  );

  assert.deepEqual(trianglesOf(panelsOf(page)[0]!.body).map(({ href, day, title }) => [href, day, title]), [
    [`/cohorts/${fingerprintHash(prompted)}`, '2026-09-18', 'Sep 18 - 3 config changes: Harness version, Skill files and System prompt changed'],
  ]);
});

test('given new cohorts on neighbouring days of 90 and one a week before, when the Cost tab is opened, then the neighbours share a triangle on the latest day and the other keeps its own', async () => {
  const skills = { ...NEWER, skills: 'k2' };
  const later = { ...skills, harnessVersion: '3.0.0' };
  const page = await open(
    [
      ...onDay('before', 5, '2026-07-01'),
      ...onDay('alone', 1, '2026-09-13', { fingerprint: NEWER }),
      ...onDay('first', 1, '2026-09-20', { fingerprint: skills }),
      ...onDay('second', 1, '2026-09-21', { fingerprint: later }),
    ],
    '?from=2026-07-01&to=2026-09-28',
  );

  assert.deepEqual(trianglesOf(panelsOf(page)[0]!.body).map(({ href, day, title }) => [href, day, title]), [
    [`/cohorts/${fingerprintHash(NEWER)}`, '2026-09-13', 'Sep 13 - Harness version changed'],
    [`/cohorts/${fingerprintHash(later)}`, '2026-09-21', 'Sep 20 to Sep 21 - 2 config changes: Skill files and Harness version changed'],
  ]);
});

test('given a new cohort on each of the last 30 days of 90, when the Cost tab is opened, then at every drawn width each triangle sits on the day of the latest change it covers, clear of the others', async () => {
  const dates = Array.from({ length: 30 }, (_, index) => new Date(Date.UTC(2026, 7, 30 + index)).toISOString().slice(0, 10));
  const versioned = (index: number) => ({ ...SONNET, harnessVersion: `2.${index}.0` });
  const page = await dashboard([
    ...onDay('before', 5, '2026-07-01'),
    ...dates.flatMap((date, index) => onDay(`release${index}-`, 1, date, { fingerprint: versioned(index) })),
  ]).costPage('?from=2026-07-01&to=2026-09-28');

  const { body } = panelsOf(page)[0]!;
  const charts = [...chartsIn(body, 'wide'), ...chartsIn(body, 'narrow')];
  const counts = charts.map((chart) => {
    const layout = chart.match(/viewBox="0 0 (\d+) /)![1];
    const triangles = trianglesOf(chart);
    const dayCenters = new Map([...chart.matchAll(/data-median data-day="([^"]+)"[^>]*translate\(([\d.]+) /g)].map(([, day, x]) => [day!, Number(x)]));

    for (const { x, day, href } of triangles) {
      assert.equal(x, dayCenters.get(day), `${layout} ${day}`);
      assert.equal(href, `/cohorts/${fingerprintHash(versioned(dates.indexOf(day)))}`);
    }
    for (const [index, { x }] of triangles.slice(1).entries()) assert.ok(x - triangles[index]!.x >= 8, `${layout} triangles overlap at ${x}`);
    assert.equal(triangles.at(-1)!.day, '2026-09-28');
    assert.match(triangles.at(-1)!.title, /^(Sep \d+ to Sep 28 - \d+ config changes: |Sep 28 - )Harness version changed$/);
    assert.equal(triangles.reduce((total, { title }) => total + Number(title.match(/(\d+) config changes/)?.[1] ?? 1), 0), dates.length);
    return triangles.length;
  });

  assert.equal(counts.length, 6);
  assert.ok(counts.at(-1)! < counts[0]!, `the phone chart has ${counts.at(-1)} triangles and the narrowest wide one ${counts[0]}`);
});

const marked = (page: string) => trianglesOf(panelsOf(page)[0]!.body).map(({ day, title }) => [day, title]);

const SEPTEMBER_SECOND_HALF = '?from=2026-09-15&to=2026-09-28';

test('given a cohort that first ran just before the picked range and one that first ran inside it, when the Cost tab is opened, then only the second\'s first day has a triangle', async () => {
  const before = [...onDay('old', 1, '2026-09-01'), ...onDay('newer', 1, '2026-09-02', { fingerprint: NEWER })];

  const alreadyRun = await open([...before, ...onDay('old-again', 5, '2026-09-16'), ...onDay('newer-again', 1, '2026-09-20', { fingerprint: NEWER })], SEPTEMBER_SECOND_HALF);
  const firstInRange = await open([...onDay('old', 1, '2026-09-01'), ...onDay('newer', 5, '2026-09-16', { fingerprint: NEWER })], SEPTEMBER_SECOND_HALF);

  assert.deepEqual(marked(alreadyRun), []);
  assert.deepEqual(marked(firstInRange), [['2026-09-16', 'Sep 16 - Harness version changed']]);
});

test('given a new cohort whose first workload has no price, when the Cost tab is opened, then the triangle is on the day it first ran', async () => {
  const page = await open([
    ...onDay('before', 5, '2026-09-01', { cost: 0, listPrice: 2 }),
    ...onDay('unpriced', 1, '2026-09-08', { cost: 0, listPrice: null, fingerprint: NEWER }),
    ...onDay('priced', 1, '2026-09-15', { cost: 0, listPrice: 2, fingerprint: NEWER }),
  ]);

  assert.deepEqual(marked(page), [['2026-09-08', 'Sep 8 - Harness version changed']]);
});
