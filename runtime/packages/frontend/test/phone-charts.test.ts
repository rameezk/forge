import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartsIn } from './html.ts';
import { dashboard, GLM, SONNET, SPEND_NOW, type Seed } from './insights-seed.ts';

const workload = (id: string, start: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, start, seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

const days = (prefix: string, from: number, overrides: Partial<Seed> = {}): Seed[] =>
  [0, 1, 2, 3, 4].map((index) => workload(`${prefix}${index}`, `2026-10-${String(from + index).padStart(2, '0')}T09:00:00.000Z`, overrides));

const SEEDS: Seed[] = [
  ...days('glm', 1, { fingerprint: GLM, number: 11, pullRequest: { state: 'merged', rework: 0 } }),
  ...days('sonnet', 6, { cost: 2 }),
  ...days('bumped', 11, { cost: 3, fingerprint: { ...SONNET, harnessVersion: '2.0.0' } }),
];

const DATA = /(?:<a href="[^"]*" aria-label="[^"]*"|data-(?:column|segment|median|step-middle|step(?!-))\b[^>]*?(?=\s(?:x|y|x1|class|transform)=|>)|<title>[^<]*<\/title>)/g;

const TRIANGLES = /<a href="[^"]*" data-config-change[\s\S]*?<\/a>/g;

const dataOf = (chart: string): string[] => chart.replace(TRIANGLES, '').match(DATA) ?? [];

const SPEND_SEEDS: Seed[] = [
  ...SEEDS,
  ...days('open', 1, { number: 12, pullRequest: { state: 'open', rework: 0 } }),
  ...days('closed', 6, { number: 13, pullRequest: { state: 'closed', rework: 0 } }),
  ...days('subscription', 1, { cost: 0, listPrice: 5, number: 14, pullRequest: { state: 'merged', rework: 0 } }),
  ...days('subscription-open', 6, { cost: 0, listPrice: 6, number: 15, pullRequest: { state: 'open', rework: 0 } }),
  ...days('subscription-failed', 11, { cost: 0, listPrice: 7 }),
];

const spendPanelsIn = (page: string, basis: 'billed' | 'list-price'): string[] =>
  page.match(new RegExp(`<svg[^>]*data-spend-panel="${basis}"[\\s\\S]*?</svg>`, 'g')) ?? [];

const widthOf = (chart: string): number => Number(chart.match(/viewBox="0 0 (\d+) /)![1]);

test('given billed and list-price spend that is merged, still open and not merged, when the Cost tab is opened with daily, weekly and monthly columns, then each panel is drawn at six widths with the same data', async () => {
  const { costPage } = dashboard(SPEND_SEEDS, undefined, { clock: () => new Date(SPEND_NOW) });

  for (const period of ['day', 'week', 'month']) {
    const page = await costPage(`?per=${period}`);

    for (const basis of ['billed', 'list-price'] as const) {
      const versions = spendPanelsIn(page, basis);
      const data = versions.map(dataOf);

      assert.deepEqual(versions.map(widthOf), [574, 720, 958, 1214, 1480, 288]);
      for (const segment of ['merged', 'open', 'nothing']) assert.match(versions[0]!, new RegExp(`data-segment="${segment}"`));
      assert.notDeepEqual(data[0], []);
      for (const other of data) assert.deepEqual(other, data[0]);
    }
  }
});

const typicalPanelsIn = (page: string): string[][] =>
  [...page.matchAll(/<figure[^>]*data-typical-panel[\s\S]*?<\/figure>/g)].map(([figure]) => figure.match(/<svg[\s\S]*?<\/svg>/g) ?? []);

const PANELS: Seed[] = [...SEEDS, ...days('site', 6, { repository: 'site', cost: 4 }), ...days('site-bumped', 11, { repository: 'site', cost: 5, fingerprint: { ...SONNET, harnessVersion: '2.0.0' } })];

const assertDrawnAt = async (seeds: Seed[], panels: number, widths: number[]): Promise<void> => {
  const { costPage } = dashboard(seeds, undefined, { clock: () => new Date(SPEND_NOW) });

  for (const period of ['day', 'week', 'month']) {
    const drawn = typicalPanelsIn(await costPage(`?per=${period}`));

    assert.equal(drawn.length, panels);
    for (const versions of drawn) {
      const data = versions.map(dataOf);
      assert.deepEqual(versions.map(widthOf), widths);
      for (const mark of [/^data-step=/, /^data-median/, /^<title>/]) assert.ok(data[0]!.some((entry) => mark.test(entry)), `no ${mark}`);
      for (const other of data) assert.deepEqual(other, data[0]);
    }
  }
};

test('given two typical cost panels with several steps, when the Cost tab is opened with daily, weekly and monthly columns, then each is drawn at every width with the same steps, dots and hover text, triangles aside', async () => {
  await assertDrawnAt(PANELS, 2, [595, 348, 470, 595, 723, 288]);
});

test('given one typical cost panel with several steps, when the Cost tab is opened with daily, weekly and monthly columns, then it is drawn at every lone width with the same steps, dots and hover text, triangles aside', async () => {
  await assertDrawnAt(SEEDS, 1, [574, 720, 958, 1214, 1480, 288]);
});

test('given a lone panel with a short step between two others, when the Cost tab is opened, then wider versions carry more date labels and the step label that only fits there', async () => {
  const opus = { ...SONNET, model: 'anthropic/claude-opus-5.5' };
  const { costPage } = dashboard(
    [...days('long', 1, { fingerprint: GLM }), ...days('short', 16, { fingerprint: opus }), ...days('newest', 26)].map((seed) => ({ ...seed, start: seed.start!.replace('2026-10', '2026-09') })),
    undefined,
    { clock: () => new Date(SPEND_NOW) },
  );

  const [versions] = typicalPanelsIn(await costPage('?from=2026-07-20&to=2026-10-17'));
  const byWidth = [...versions!].sort((a, b) => widthOf(a) - widthOf(b)).filter((chart) => widthOf(chart) !== 288);

  const dates = byWidth.map((chart) => chart.match(/data-day-label/g)!.length);
  assert.deepEqual(dates, [...new Set(dates)].sort((a, b) => a - b));
  const steps = byWidth.map((chart) => chart.match(/<tspan[^>]*>[^<]*·[^<]*<\/tspan>/g)!.length);
  assert.deepEqual(steps, [...steps].sort((a, b) => a - b));
  assert.ok(steps.at(-1)! > steps[0]!, `step labels ${steps}`);
});

test('given daily columns over three months, when the Cost tab is opened, then each wider version of the spend chart carries more date labels', async () => {
  const { costPage } = dashboard(SEEDS, undefined, { clock: () => new Date(SPEND_NOW) });

  const page = await costPage('?from=2026-07-20&to=2026-10-17&per=day');

  const counts = spendPanelsIn(page, 'billed')
    .sort((a, b) => widthOf(a) - widthOf(b))
    .map((chart) => chart.match(/data-day-label/g)!.length);
  assert.deepEqual(counts, [...new Set(counts)].sort((a, b) => a - b));
  assert.equal(counts.length, 6);
});

const widestOf = (chart: string, pattern: RegExp): number => Math.max(...[...chart.matchAll(pattern)].map(([, width]) => Number(width)));

test('given spend over three months in monthly columns, when the Cost tab is opened, then the widest version has 96 unit bars with 104 unit targets, no version goes above either and the phone keeps 40 and 48', async () => {
  const { costPage } = dashboard(SEEDS, undefined, { clock: () => new Date(SPEND_NOW) });

  const page = await costPage('?from=2026-08-01&to=2026-10-17&per=month');

  const limits = Object.fromEntries(
    spendPanelsIn(page, 'billed').map((chart) => [
      widthOf(chart),
      [widestOf(chart, /data-segment="[^"]*"[^>]*?\swidth="([^"]+)"/g), widestOf(chart, /width="([^"]+)"[^>]*class="fill-transparent"/g)],
    ]),
  );
  assert.deepEqual(limits[1480], [96, 104]);
  assert.deepEqual(limits[288], [40, 48]);
  for (const [bar, target] of Object.values(limits)) {
    assert.ok(bar! <= 96 && target! <= 104, `bar ${bar}, target ${target}`);
  }
});
