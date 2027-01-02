import type { Locator } from '@playwright/test';
import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const NOW = '2026-09-28T10:00:00.000Z';

const ticket = (number: number): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: NOW,
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
});

const seed = (store: Store, openPullRequests: number) => {
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: NOW, requests: [], closed: [], tickets: [1, 2, 3, 4, 5, 6].map(ticket) });
  for (const number of [1, 2, 3, 4, 5].slice(0, openPullRequests + 1)) {
    const start = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), Number.POSITIVE_INFINITY, null);
    if (!('started' in start)) throw new Error('dispatch did not start');
    if (number > 1) store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: number + 100, url: `https://github.com/rameezk/forge/pull/${number + 100}` } }, new Date().toISOString());
  }
};

const colourOf = (locator: Locator) => locator.evaluate((element) => (globalThis as unknown as { getComputedStyle: (node: unknown) => { color: string } }).getComputedStyle(element).color);

const sidewaysOverflow = (locator: Locator) => locator.evaluate((element) => element.scrollWidth - element.clientWidth);

for (const [width, height, header] of [
  [1024, 800, '[data-column-header="STAGE"]'],
  [1728, 1000, '[data-column-header="STAGE"]'],
  [393, 852, '[data-column="STAGE"] [data-stage-header]'],
] as const) {
  test(`given both limits reached, when the Board under /next is opened ${width} wide, then both headers show their limit inside them in amber`, async ({ dashboard, page }) => {
    seed(dashboard.store, 4);
    await page.setViewportSize({ width, height });
    await page.goto('/next/board');

    const limitIn = (stage: string) => page.locator(`${header.replace('STAGE', stage)} [data-header-limit]`);
    const running = limitIn('running');
    const review = limitIn('in-review');

    await expect(running).toHaveText('1 of 1 slot');
    await expect(review).toHaveText('5 of 5 places');
    const amber = await colourOf(page.locator('article [data-held]').first());
    expect(await colourOf(running.getByText('1 of 1 slot'))).toBe(amber);
    expect(await colourOf(review.getByText('5 of 5 places'))).toBe(amber);
    for (const limit of [running, review]) {
      await expect(limit.getByRole('img')).toBeVisible();
      expect(await sidewaysOverflow(limit)).toBe(0);
      expect(await sidewaysOverflow(limit.locator('xpath=..'))).toBe(0);
    }
    expect(await sidewaysOverflow(page.locator('html'))).toBe(0);
  });
}

test('given free review places, when the Board under /next is opened, then the places are not amber', async ({ dashboard, page }) => {
  seed(dashboard.store, 2);
  await page.goto('/next/board');

  const review = page.locator('[data-column-header="in-review"] [data-header-limit]').getByText('3 of 5 places');
  const running = page.locator('[data-column-header="running"] [data-header-limit]').getByText('1 of 1 slot');

  expect(await colourOf(review)).not.toBe(await colourOf(running));
});
