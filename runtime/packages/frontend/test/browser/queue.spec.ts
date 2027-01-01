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

const poll = (store: Store, tickets: Ticket[]) => {
  const repository = { repository: 'forge', github: 'rameezk/forge' };
  store.frontier.replaceFrontier({ ...repository, polledAt: new Date().toISOString(), closed: [], requests: [], tickets });
  store.frontier.recordBranchRules({ ...repository, failures: [] });
};

const seed = (store: Store) => poll(store, [ticket(1), ticket(2), ticket(3)]);

const rows = (page: Page) =>
  page.locator('[data-queue-entry]').evaluateAll((entries) =>
    entries.map((entry) => `${entry.querySelector('[data-queue-position]')?.textContent ?? ''} ${entry.querySelector('a')!.textContent}`),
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

    test('given the Queue page is showing that a low disk holds new work, when 10% is free again, then the line goes without a reload', async ({ dashboard, page }) => {
      seed(dashboard.store);
      dashboard.setDiskFree(0.09);
      await page.goto('/queue');
      await expect(page.locator('#live')).toHaveAttribute('data-state', 'live');
      const line = page.locator('[data-queue-low-disk]');
      await expect(line).toHaveText('New work is held because the disk is low');
      const first = page.locator('[data-queue-entry]').first();
      expect((await line.boundingBox())!.y).toBeLessThan((await first.boundingBox())!.y);
      expect((await line.boundingBox())!.width).toBeCloseTo((await first.boundingBox())!.width, 0);
      expect(await sidewaysOverflow(page)).toBe(0);
      for (const corner of ['border-top-left-radius', 'border-top-right-radius']) await expect(line).toHaveCSS(corner, '7px');
      await page.locator('body').evaluate((element) => element.setAttribute('data-not-reloaded', ''));

      dashboard.setDiskFree(0.1);

      await expect(line).toHaveCount(0);
      expect(await rows(page)).toEqual(['1 #1', '2 #2', '3 #3']);
      await expect(page.locator('body[data-not-reloaded]')).toHaveCount(1);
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

const issue = (number: number, repository = 'forge') => ({ github: `rameezk/${repository}`, number, url: `https://github.com/rameezk/${repository}/issues/${number}` });

const titled = (number: number, title: string, ...blockers: ReturnType<typeof issue>[]): Ticket => ({ ...ticket(number), title, blocked: blockers.length > 0, blockedBy: blockers });

const chainTitle = 'Group blockers outside the queue';

const seedChain = (store: Store, first = 'Read the queue'): void => {
  poll(store, [
    titled(1, first),
    titled(2, 'Show the chains behind each entry, with a title long enough to wrap on a narrow phone screen', issue(1), issue(123456, 'a-repository-with-a-very-long-name-that-cannot-break')),
    titled(3, chainTitle, issue(2)),
  ]);
};

test('given an entry that unblocks other tickets, when the page is opened on a phone, then the chain is folded under its entry, opens on a tap, stays open as the page updates and does not scroll sideways', async ({ page, dashboard }) => {
  const { store } = dashboard;
  seedChain(store);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/queue');

  const entry = page.locator('[data-queue-entry]').first();
  const chained = entry.locator('[data-queue-node]').filter({ hasText: chainTitle });
  await expect(entry.getByText('Unblocks 2').filter({ visible: true })).toHaveCount(1);
  await expect(chained.filter({ visible: true })).toHaveCount(0);

  await entry.locator('summary').click();

  await expect(chained.filter({ visible: true })).toHaveCount(1);
  seedChain(store, 'Read the queue, retitled');
  await expect(entry.locator('[data-queue-title]')).toHaveText('Read the queue, retitled');
  await expect(chained.filter({ visible: true })).toHaveCount(1);

  seedChain(store);
  await expect(entry.locator('[data-queue-title]')).toHaveText('Read the queue');
  expect(await sidewaysOverflow(page)).toBe(0);
});

test('given an entry that unblocks other tickets, when the page is opened on a desktop, then the chain is shown beside its entry with no fold', async ({ page, dashboard }) => {
  seedChain(dashboard.store);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/queue');

  const entry = page.locator('[data-queue-entry]').first();
  await expect(entry.locator('summary')).toBeHidden();
  const title = await entry.locator('[data-queue-title]').boundingBox();
  const chain = await entry.locator('[data-queue-chain]').filter({ visible: true }).first().boundingBox();
  expect(chain!.x).toBeGreaterThan(title!.x + title!.width - 1);
  expect(await sidewaysOverflow(page)).toBe(0);
});

for (const [screen, viewport] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`given a blocker not handed off, when it is handed off while the Queue page is open on a ${screen}, then it and its chain move into the numbered entries`, async ({ page, dashboard }) => {
    const { store } = dashboard;
    const blocker = issue(9, 'a-repository-with-a-very-long-name-that-cannot-break');
    const held = titled(2, 'Show the chains behind each entry, with a title long enough to wrap on a narrow phone screen', issue(1), blocker);
    poll(store, [{ ...titled(1, 'Read the queue'), forgeReady: false }, held]);
    await page.setViewportSize(viewport);
    await page.goto('/queue');
    await expect(page.locator('#live')).toHaveAttribute('data-state', 'live');
    await expect(page.locator('[data-queue-blockers] h2')).toHaveText(['Not handed off', 'Outside forge']);
    expect(await sidewaysOverflow(page)).toBe(0);

    poll(store, [titled(1, 'Read the queue'), held]);

    await expect(page.locator('[data-queue-blockers] h2')).toHaveText(['Outside forge']);
    await expect.poll(() => rows(page).then((all) => all[0])).toBe('1 #1');
    await expect(page.locator('[data-queue] [data-queue-node]').filter({ hasText: 'Show the chains' }).first()).toBeAttached();
    expect(await sidewaysOverflow(page)).toBe(0);
  });
}
