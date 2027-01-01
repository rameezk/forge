import { expect, test } from './dashboard.ts';

const ticket = (number: number, title: string) => ({
  number,
  title,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: true,
  blocked: false,
  forHuman: true,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
});

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  for (const [width, height] of [[393, 852], [1728, 1000], [3840, 1500]] as const) {
    test(`given tickets ${width} wide, when the operator types a term in Find a ticket, then nothing filters until Enter puts it in the address`, async ({ dashboard, page }) => {
      dashboard.store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-28T10:00:00.000Z', tickets: [ticket(2, 'Offline maps'), ticket(3, 'Route cards')], closed: [], requests: [] });
      await page.setViewportSize({ width, height });
      await page.goto('/next');
      const box = page.getByRole('searchbox', { name: 'Find a ticket' });
      const rows = page.getByRole('article');

      await box.fill('offline');
      await expect(rows).toHaveCount(2);
      await box.press('Enter');

      await expect(page).toHaveURL(/\/next\?find=offline$/);
      await expect(rows).toHaveCount(1);
      await page.reload();
      await expect(rows).toHaveCount(1);
      await expect(box).toHaveValue('offline');
      expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    });
  }
});

test('given a term typed but not yet submitted, when a live update arrives, then the term stays in the box and nothing filters', async ({ dashboard, page }) => {
  const poll = (...tickets: ReturnType<typeof ticket>[]) => dashboard.store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-28T10:00:00.000Z', tickets, closed: [], requests: [] });
  poll(ticket(2, 'Offline maps'));
  await page.goto('/next');
  const box = page.getByRole('searchbox', { name: 'Find a ticket' });
  await box.fill('offline');

  poll(ticket(2, 'Offline maps'), ticket(3, 'Route cards'));

  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(box).toHaveValue('offline');
});

for (const width of [1024, 1728, 3840]) {
  test(`given the Overview ${width} wide, when it is opened, then Find a ticket sits to the right of the headline with its whole hint showing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/next');

    const box = page.getByRole('searchbox', { name: 'Find a ticket' });
    const [headline, find] = [await page.getByRole('heading', { level: 1 }).boundingBox(), await page.getByRole('search').boundingBox()];

    expect(find!.x).toBeGreaterThanOrEqual(headline!.x + headline!.width);
    expect(find!.x + find!.width).toBeCloseTo((await page.getByRole('region', { name: 'Summary' }).boundingBox())!.width + headline!.x, 0);
    expect(Math.abs(find!.y + find!.height / 2 - (headline!.y + headline!.height / 2))).toBeLessThan(2);
    await box.evaluate((element) => {
      const input = element as unknown as { value: string; placeholder: string };
      input.value = input.placeholder;
    });
    expect(await box.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });
}
