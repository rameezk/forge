import { seedStore, type Seed } from '../insights-seed.ts';
import { expect, test } from './dashboard.ts';

const base = { seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 };

const SEEDS: Seed[] = [
  { ...base, id: 'a1', pullRequest: { state: 'merged', rework: 0 }, size: { number: 1, reviewable: 120, closedAt: '2026-09-10T10:00:00.000Z' } },
  { ...base, id: 'a2', pullRequest: { state: 'closed', rework: 0 }, size: { number: 2, reviewable: 900, moved: 200, lockfile: 1500, testData: 40, merged: false, closedAt: '2026-09-22T10:00:00.000Z' } },
];

test('given recorded pull requests, when the Size tab is opened at phone width, then the chart and the largest list fit and the page does not scroll sideways', async ({ dashboard, page }) => {
  seedStore(dashboard.store, SEEDS);
  await page.setViewportSize({ width: 375, height: 800 });

  await page.goto('/insights?tab=size');

  await expect(page.locator('[data-largest]')).toHaveCount(2);
  await expect(page.locator('[data-budget]')).toHaveCount(1);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});
