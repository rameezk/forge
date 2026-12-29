import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboard, GLM, SONNET, SPEND_NOW, type Seed } from './insights-seed.ts';

const workload = (id: string, start: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, start, seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

const days = (prefix: string, from: number, overrides: Partial<Seed> = {}): Seed[] =>
  [0, 1, 2, 3, 4].map((index) => workload(`${prefix}${index}`, `2026-10-${String(from + index).padStart(2, '0')}T09:00:00.000Z`, overrides));

const SEEDS: Seed[] = [
  ...days('glm', 1, { fingerprint: GLM, number: 11, pullRequest: { state: 'merged', rework: 0 } }),
  ...days('sonnet', 6, { cost: 2 }),
  ...days('bumped', 11, { cost: 3, fingerprint: { ...SONNET, harnessVersion: '2.0.0' } }),
];

const chartsOf = (page: string, width: 'wide' | 'narrow'): string[] =>
  [...page.matchAll(/<svg[^>]*\sdata-chart-width="([^"]+)"[\s\S]*?<\/svg>/g)].filter(([, found]) => found === width).map(([svg]) => svg);

const DATA = /(?:<a href="[^"]*"(?: aria-label="[^"]*"| data-config-change data-day="[^"]*")|data-(?:column|segment|median|step-middle|step(?!-))\b[^>]*?(?=\s(?:x|y|x1|class|transform)=|>)|<title>[^<]*<\/title>)/g;

const dataOf = (chart: string): string[] => chart.match(DATA) ?? [];

test('given merged spend, steps and a config change, when the Cost tab is opened with daily, weekly and monthly columns, then each narrow chart carries the same data as its wide one', async () => {
  const { costPage } = dashboard(SEEDS, undefined, { clock: () => new Date(SPEND_NOW) });

  for (const period of ['day', 'week', 'month']) {
    const page = await costPage(`?per=${period}`);
    const wide = chartsOf(page, 'wide').map(dataOf);

    assert.equal(wide.length, 2);
    assert.deepEqual(chartsOf(page, 'narrow').map(dataOf), wide);
    for (const data of wide) assert.notDeepEqual(data, []);
  }
});
