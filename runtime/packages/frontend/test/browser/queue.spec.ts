import type { Page } from '@playwright/test';
import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const ticket = (number: number): Ticket => ({
  number,
  title: `Show the queue of work forge will start next across every managed repository, ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: `2026-09-20T10:00:0${number}Z`,
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
});

const seed = (store: Store) => {
  const repository = { repository: 'forge', github: 'rameezk/forge' };
  store.frontier.replaceFrontier({ ...repository, polledAt: new Date().toISOString(), closed: [], requests: [], tickets: [ticket(1), ticket(2), ticket(3)] });
  store.frontier.recordBranchRules({ ...repository, failures: [] });
};

const rows = (page: Page) =>
  page.locator('[data-queue-entry]').evaluateAll((entries) =>
    entries.map((entry) => `${entry.querySelector('[data-queue-position]')!.textContent} ${entry.querySelector('a')!.textContent}`),
  );

const sidewaysOverflow = (page: Page) => page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth);

for (const [screen, viewport] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 800 }]] as const) {
  test.describe(`on a ${screen}`, () => {
    test.use({ viewport });

    test('given the Queue page is open, when the first entry starts running, then it moves to Now and the rest renumber without a reload', async ({ dashboard, page }) => {
      seed(dashboard.store);
      await page.goto('/queue');
      await expect(page.locator('#live')).toHaveAttribute('data-state', 'live');
      expect(await rows(page)).toEqual(['1 #1', '2 #2', '3 #3']);
      await page.locator('body').evaluate((element) => element.setAttribute('data-not-reloaded', ''));

      dashboard.store.workloads.startDispatch({ repository: 'forge', number: 1, url: ticket(1).url }, 'run-1', new Date().toISOString(), 10, null);

      await expect.poll(() => rows(page)).toEqual(['Now #1', '1 #2', '2 #3']);
      await expect(page.locator('body[data-not-reloaded]')).toHaveCount(1);
      expect(await sidewaysOverflow(page)).toBe(0);
    });

    test('given more queued tickets than the review limit has room for, when the Queue page is opened, then a line across the list marks where it is reached', async ({ dashboard, page }) => {
      seed(dashboard.store);
      for (const number of [11, 12, 13]) {
        const at = new Date().toISOString();
        const start = dashboard.store.workloads.startDispatch({ repository: 'forge', number, url: ticket(number).url }, `run-${number}`, at, 10, null);
        if (!('started' in start)) throw new Error('not started');
        dashboard.store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: number + 100, url: `https://github.com/rameezk/forge/pull/${number + 100}` } }, at);
      }

      await page.goto('/queue');

      const items = page.locator('[data-queue] > li');
      await expect(items).toHaveCount(4);
      await expect(items.nth(2)).toHaveText('Review limit: tickets below wait until a pull request merges or closes');
      expect(await sidewaysOverflow(page)).toBe(0);
    });

    test('given an open Queue page, when a poll of the repository fails, then its tickets move to Held, unnumbered and with the reason, without a reload', async ({ dashboard, page }) => {
      seed(dashboard.store);
      await page.goto('/queue');
      await expect(page.locator('#live')).toHaveAttribute('data-state', 'live');
      await expect(page.getByRole('heading', { name: 'Held' })).toHaveCount(0);

      dashboard.store.frontier.recordFrontierError({ repository: 'forge', github: 'rameezk/forge', message: 'boom', failedAt: new Date().toISOString() });

      const held = page.locator('[data-queue-held]');
      await expect(held.getByRole('heading', { name: 'Held' })).toBeVisible();
      await expect(held.locator('[data-queue-entry]')).toHaveCount(3);
      await expect(held.locator('[data-queue-position]')).toHaveCount(0);
      await expect(held.locator('[data-queue-hold]').first()).toHaveText("Its repository's last poll failed");
      expect(await sidewaysOverflow(page)).toBe(0);
    });
  });
}
