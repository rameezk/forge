import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const LONG = 'a_very_long_ticket_title_without_any_break_'.repeat(3);

const LONG_SPEC = { number: 80, title: LONG, url: 'https://github.com/rameezk/forge/issues/80' };

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: LONG_SPEC,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...overrides,
});

const seed = (store: Store) =>
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: '2026-09-28T10:00:00.000Z',
    tickets: [ticket(2, { title: LONG }), ticket(3, { forHuman: true }), ticket(4, { parent: null })],
    closed: [],
    requests: [],
  });

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  for (const [width, height] of [[393, 852], [1024, 800], [1728, 1000], [3840, 1500]] as const) {
    test(`given the Overview ${width} wide, when the operator groups by Spec, then the list is grouped, the address holds it and nothing scrolls sideways`, async ({ dashboard, page }) => {
      seed(dashboard.store);
      await page.setViewportSize({ width, height });
      await page.goto('/next');

      await page.getByRole('navigation', { name: 'Group by' }).getByRole('link', { name: 'Spec' }).click();

      await expect(page).toHaveURL(/\/next\?group=spec$/);
      await expect(page.getByRole('region', { name: 'No spec' }).getByRole('link', { name: 'Ticket 4' })).toBeVisible();
      await expect(page.getByRole('region', { name: /^Spec #80/ }).getByRole('article')).toHaveCount(2);
      const region = page.getByRole('region', { name: /^Spec #80/ });
      const [name, count] = [await region.getByRole('heading').boundingBox(), await region.getByText('2', { exact: true }).boundingBox()];
      expect(count!.y + count!.height).toBeLessThanOrEqual(name!.y + name!.height);
      expect(count!.x).toBeGreaterThanOrEqual(name!.x + name!.width);
      expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    });
  }
});
