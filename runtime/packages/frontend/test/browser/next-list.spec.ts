import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const LONG = 'a_very_long_ticket_title_without_any_break_'.repeat(3);

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: { number: 80, title: 'Routes that work offline', url: 'https://github.com/rameezk/forge/issues/80' },
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...overrides,
});

const seed = (store: Store) => {
  const numbers = Array.from({ length: 12 }, (_, index) => index + 2);
  for (const number of numbers) {
    const start = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, '2026-09-28T10:00:00.000Z', Number.POSITIVE_INFINITY, null);
    if (!('started' in start)) throw new Error(`dispatch ${number} did not start`);
    store.workloads.endDispatch(
      start.started,
      number < 10 ? { state: 'done', pullRequest: { number: number + 100, url: `https://github.com/rameezk/forge/pull/${number + 100}` } } : { state: 'failed', reason: 'errored', detail: LONG },
      '2026-09-28T10:30:00.000Z',
    );
  }
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-28T10:00:00.000Z', tickets: numbers.map((number) => ticket(number, number === 2 ? { title: LONG } : {})), closed: [], requests: [] });
};

for (const [width, height] of [[393, 852], [1024, 800], [1728, 1000], [3840, 1500]] as const) {
  test(`given long rows ${width} wide, when the operator follows the failed figure, then the group lands in view below what is pinned and nothing scrolls sideways`, async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.setViewportSize({ width, height });
    await page.goto('/next');

    await page.getByRole('region', { name: 'Summary' }).getByRole('link', { name: /failed/ }).click();

    const heading = page.getByRole('region', { name: 'Failed' }).getByRole('heading', { name: 'Failed' });
    await expect(heading).toBeInViewport();
    expect(
      await heading.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const topmost = element.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return element === topmost || element.contains(topmost);
      }),
    ).toBe(true);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });
}

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  for (const [width, height] of [[393, 852], [1728, 1000]] as const) {
    test(`given more requests than To refine shows at once ${width} wide, when the operator opens Show all, then the rest appear`, async ({ dashboard, page }) => {
      const requests = Array.from({ length: 7 }, (_, index) => ({ number: index + 2, title: `Request ${index + 2}`, url: `https://github.com/rameezk/forge/issues/${index + 2}`, createdAt: '2026-09-28T10:00:00.000Z' }));
      dashboard.store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-28T10:00:00.000Z', tickets: [], closed: [], requests });
      await page.setViewportSize({ width, height });
      await page.goto('/next');

      const group = page.getByRole('region', { name: 'To refine' });
      const last = group.getByRole('link', { name: 'Request 8' });
      await expect(group.getByRole('link', { name: 'Request 5' })).toBeVisible();
      await expect(last).toBeHidden();

      await group.getByText('Show all 7').click();

      await expect(last).toBeVisible();
      await expect(group.getByText('Show fewer')).toBeVisible();
    });
  }
});

test('given a row waiting on a person on a laptop, when the Overview is opened, then since when sits at the right of the row', async ({ dashboard, page }) => {
  const requests = [{ number: 2, title: 'Request 2', url: 'https://github.com/rameezk/forge/issues/2', createdAt: '2026-09-28T10:00:00.000Z' }];
  dashboard.store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-28T10:00:00.000Z', tickets: [], closed: [], requests });
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.goto('/next');

  const row = page.getByRole('region', { name: 'To refine' }).getByRole('article');
  const [rowBox, sinceBox] = [await row.boundingBox(), await row.getByText(/^since/).boundingBox()];

  expect(rowBox!.x + rowBox!.width - (sinceBox!.x + sinceBox!.width)).toBeLessThan(24);
});
