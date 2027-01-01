import type { Locator, Page } from '@playwright/test';
import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: false,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...overrides,
});

const seed = (store: Store) => {
  const tickets = [
    ticket(1, { forHuman: true }),
    ticket(2, { forgeReady: true }),
    ticket(3, { blocked: true }),
    ticket(4),
  ];
  for (const repository of ['forge', 'trailhead']) {
    store.frontier.replaceFrontier({ repository, github: `rameezk/${repository}`, polledAt: '2026-09-28T10:00:00.000Z', tickets, closed: [], requests: [] });
  }
  store.frontier.recordBranchRules({ repository: 'trailhead', github: 'rameezk/trailhead', failures: ['its default branch does not require an approving review'] });
};

const sidewaysOverflow = (locator: Locator) => locator.evaluate((element) => element.scrollWidth - element.clientWidth);

const matrixOf = (page: Page) => page.getByRole('region', { name: 'Tickets by repository and stage' });

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 393, height: 852 } });

  test('given two repositories on a phone, when the operator taps the folded list, then it opens and nothing scrolls sideways', async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.goto('/next');
    const matrix = matrixOf(page);
    await expect(matrix.getByRole('table')).toBeHidden();
    await expect(matrix.getByRole('listitem')).toHaveCount(0);

    await matrix.getByText('By repository').click();

    const items = matrix.getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(items.last()).toContainText('Stopped: branch rules failing');
    await expect(items.last()).toContainText('1 ready for human');
    for (const item of await items.all()) await expect(item).toBeVisible();
    expect(await sidewaysOverflow(page.locator('html'))).toBe(0);
  });
});

test('given the folded list opened on a phone, when a live update arrives, then it stays open', async ({ dashboard, page }) => {
  seed(dashboard.store);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/next');
  await expect(page.getByRole('status')).toHaveText('Live');
  await matrixOf(page).getByText('By repository').click();

  dashboard.store.frontier.recordFrontierError({ repository: 'forge', github: 'rameezk/forge', message: 'GitHub answered 401', failedAt: new Date().toISOString() });

  await expect(matrixOf(page).getByRole('listitem').first()).toContainText('Stopped: last poll failed');
  await expect(matrixOf(page).getByRole('listitem').first()).toBeVisible();
});

test('given a long repository name with nowhere to break, when /next is opened 1024 wide, then it wraps inside its column', async ({ dashboard, page }) => {
  seed(dashboard.store);
  const repository = 'a_very_long_repository_name_without_any_break';
  dashboard.store.frontier.replaceFrontier({ repository, github: `rameezk/${repository}`, polledAt: '2026-09-28T10:00:00.000Z', tickets: [], closed: [], requests: [] });
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('/next');

  const heading = matrixOf(page).getByRole('row', { name: repository }).getByRole('rowheader');

  expect(await sidewaysOverflow(heading)).toBeLessThanOrEqual(0);
});

for (const width of [1024, 1728, 3840] as const) {
  test(`given two repositories ${width} wide, when /next is opened, then the matrix is a table that fits, with no folded list`, async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/next');
    const matrix = matrixOf(page);

    await expect(matrix.getByRole('table')).toBeVisible();
    await expect(matrix.getByText('By repository')).toBeHidden();
    await expect(matrix.getByRole('row', { name: 'trailhead' })).toContainText('Stopped: branch rules failing');
    expect(await sidewaysOverflow(matrix)).toBe(0);
    for (const cell of await matrix.locator('th, td').all()) expect(await sidewaysOverflow(cell)).toBeLessThanOrEqual(0);
    expect(await sidewaysOverflow(page.locator('html'))).toBe(0);
  });
}
