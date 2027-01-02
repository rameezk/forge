import type { Locator } from '@playwright/test';
import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const NOW = '2026-09-28T10:00:00.000Z';

const ticket = (number: number, fields: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: NOW,
  forgeReady: false,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...fields,
});

const seed = (store: Store, tickets: Ticket[]) =>
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: NOW, requests: [], closed: [], tickets });

const seedEveryStage = (store: Store) => {
  const closed = Array.from({ length: 7 }, (_, index) => ({ number: 20 + index, title: `A closed ticket with a title long enough to be cut off in a narrow column ${index}`, url: `https://github.com/rameezk/forge/issues/${20 + index}`, parent: null, createdAt: NOW, closedAt: new Date(Date.now() - index * 8 * 3_600_000).toISOString(), forHuman: index === 1 }));
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: NOW,
    closed,
    requests: [{ number: 1, title: 'A request to refine', url: 'https://github.com/rameezk/forge/issues/1', createdAt: NOW }],
    tickets: [
      ticket(2, { blocked: true, blockedBy: [{ github: 'rameezk/forge', number: 3, url: 'https://github.com/rameezk/forge/issues/3' }] }),
      ticket(3, { forHuman: true }),
      ticket(4),
      ticket(5, { forgeReady: true }),
      ticket(6, { forgeReady: true }),
      ticket(7, { forgeReady: true }),
      ticket(8, { forgeReady: true }),
    ],
  });
  const start = (number: number) => {
    const started = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), Number.POSITIVE_INFINITY, null);
    if (!('started' in started)) throw new Error('not started');
    return started.started;
  };
  start(6);
  store.workloads.endDispatch(start(7), { state: 'done', pullRequest: { number: 107, url: 'https://github.com/rameezk/forge/pull/107' } }, NOW);
  store.workloads.endDispatch(start(8), { state: 'failed', reason: 'check-failed', detail: 'lint' }, NOW);
};

for (const width of [1024, 1728] as const) {
  test(`given tickets in all nine stages, when the Board under /next is opened ${width} wide, then all nine columns show and the Board does not scroll sideways`, async ({ dashboard, page }) => {
    seedEveryStage(dashboard.store);
    await page.setViewportSize({ width, height: 1000 });

    await page.goto('/next/board');

    const columns = page.locator('section[data-repository="forge"] [data-column]');
    await expect(columns).toHaveCount(9);
    for (const column of await columns.all()) expect(await widthOf(column)).toBeGreaterThan(60);
    await expect(page.locator('[data-column-header]').filter({ visible: true })).toHaveCount(9);
    await expectNoSidewaysScroll(page.locator('[data-board]'));
    for (const column of await columns.all()) expect(await sidewaysOverflow(column)).toBe(0);
  });
}

const widthOf = async (locator: Locator) => (await locator.boundingBox())!.width;

const sidewaysOverflow = (locator: Locator) => locator.evaluate((element) => element.scrollWidth - element.clientWidth);

const expectNoSidewaysScroll = async (board: Locator) => {
  expect(await sidewaysOverflow(board)).toBe(0);
  expect(await sidewaysOverflow(board.page().locator('html'))).toBe(0);
};

for (const width of [1024, 1728] as const) {
  test(`given no ticket in Ready for agent or Failed, when the Board under /next is opened ${width} wide, then those stages are thin strips that name the stage`, async ({ dashboard, page }) => {
    seed(dashboard.store, [ticket(1, { blocked: true }), ticket(2, { forHuman: true }), ticket(3, { forgeReady: true })]);
    await page.setViewportSize({ width, height: 900 });

    await page.goto('/next/board');

    const lane = page.locator('section[data-repository="forge"]');
    for (const [stage, name] of [['ready-for-agent', 'Ready for agent'], ['failed', 'Failed']] as const) {
      const strip = lane.locator(`[data-column="${stage}"]`);
      expect(await widthOf(strip)).toBeLessThanOrEqual(46);
      await expect(strip.getByText(name, { exact: true }).filter({ visible: true })).toBeVisible();
      expect(await widthOf(page.locator(`[data-column-header="${stage}"]`))).toBeLessThanOrEqual(46);
    }
    for (const header of await page.locator('[data-column-header]').all()) expect(await sidewaysOverflow(header)).toBe(0);
    expect(await widthOf(lane.locator('[data-column="blocked"]'))).toBeGreaterThan(60);
    await expectNoSidewaysScroll(page.locator('[data-board]'));
  });
}

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  test('given more blocked tickets than a column shows at once, when the Board under /next is opened on a laptop, then the rest are behind "Show all", which opens them', async ({ dashboard, page }) => {
    seed(dashboard.store, Array.from({ length: 7 }, (_, index) => ticket(index + 1, { blocked: true })));
    await page.setViewportSize({ width: 1728, height: 1000 });

    await page.goto('/next/board');

    const column = page.locator('[data-column="blocked"]');
    const cards = column.locator('article').filter({ visible: true });
    await expect(cards).toHaveCount(4);
    await expect(column.locator('summary')).toHaveText(/Show all 7\s+3 more/, { useInnerText: true });

    await column.getByText('Show all 7').click();

    await expect(cards).toHaveCount(7);
    await expect(column.getByText('Show fewer')).toBeVisible();
  });
});
