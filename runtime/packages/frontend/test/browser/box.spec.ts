import { expect, test } from './dashboard.ts';

const GIB = 1024 ** 3;

for (const width of [320, 390]) {
  test(`given a sample, when the Box tab is opened ${width}px wide, then the meter fills its share and nothing widens the page`, async ({ dashboard, page }) => {
    dashboard.store.box.recordSample({ sampledAt: '2026-10-17T12:00:00.000Z', workloadMemory: { usedBytes: 4.7 * GIB, limitBytes: 6.1 * GIB } });
    await page.setViewportSize({ width, height: 700 });

    await page.goto('/insights?tab=box');

    const track = (await page.getByRole('meter', { name: 'Workload memory' }).boundingBox())!;
    const fill = (await page.getByRole('meter').locator('div').boundingBox())!;
    expect(fill.width / track.width).toBeCloseTo(4.7 / 6.1, 1);
    await expect(page.getByRole('link', { name: 'Box' })).toBeInViewport({ ratio: 1 });
    expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
