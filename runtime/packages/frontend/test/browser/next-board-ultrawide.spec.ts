import type { Locator, Page } from '@playwright/test';
import type { ClosedTicket, Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const NOW = '2026-09-28T10:00:00.000Z';

const ticket = (number: number, fields: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `A ticket with a title long enough to run over more than one line of a card ${number}`,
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

const tickets = (from: number, count: number, fields: Partial<Ticket>): Ticket[] =>
  Array.from({ length: count }, (_, index) => ticket(from + index, fields));

const seed = (store: Store, open: Ticket[], { repository = 'forge', closed = [] }: { repository?: string; closed?: ClosedTicket[] } = {}) =>
  store.frontier.replaceFrontier({ repository, github: `rameezk/${repository}`, polledAt: NOW, requests: [], closed, tickets: open });

const openBoard = async (page: Page, height = 1500) => {
  await page.setViewportSize({ width: 3840, height });
  await page.goto('/next/board');
};

const boxOf = async (locator: Locator) => (await locator.boundingBox())!;

const widthOf = async (locator: Locator) => (await boxOf(locator)).width;

const sidewaysOverflow = (locator: Locator) => locator.evaluate((element) => element.scrollWidth - element.clientWidth);

const STAGES = ['to-refine', 'blocked', 'ready-for-human', 'ready-for-agent', 'waiting-for-slot', 'running', 'in-review', 'failed', 'done'];

test('given no ticket in Ready for agent, when the Board under /next is opened 3840 wide, then all nine stages are full columns and nothing scrolls sideways', async ({ dashboard, page }) => {
  seed(dashboard.store, [ticket(1, { blocked: true }), ticket(2, { forHuman: true })]);

  await openBoard(page);

  for (const stage of STAGES) {
    const header = page.locator(`[data-column-header="${stage}"]`);
    expect(await widthOf(header)).toBeGreaterThan(250);
    await expect(header.locator('[data-column-title]')).toBeVisible();
    expect(await widthOf(page.locator(`[data-column="${stage}"]`))).toBeGreaterThan(250);
  }
  await expect(page.locator('[data-stage-strip]').filter({ visible: true })).toHaveCount(0);
  expect(await sidewaysOverflow(page.locator('[data-board]'))).toBe(0);
  expect(await sidewaysOverflow(page.locator('html'))).toBe(0);
});

for (const width of [2400, 3840] as const) {
  test(`given more lanes than a screen holds, when the Board under /next is scrolled ${width} wide, then the page scrolls, the column headers stay below the activity strip and nothing lands under them`, async ({ dashboard, page }) => {
    for (const repository of ['dotfiles', 'forge', 'hud']) {
      seed(dashboard.store, tickets(1, 4, {}), { repository });
    }
    await page.setViewportSize({ width, height: 700 });
    await page.goto('/next/board');

    expect(await page.locator('[data-board]').evaluate((board) => board.scrollHeight - board.clientHeight)).toBe(0);
    expect(await sidewaysOverflow(page.locator('html'))).toBe(0);
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.locator('html').evaluate((element) => element.scrollTop)).toBeGreaterThan(300);

    const strip = await boxOf(page.locator('[data-activity-strip]'));
    const header = await boxOf(page.locator('[data-column-header="blocked"]'));
    expect(Math.abs(header.y - (strip.y + strip.height))).toBeLessThanOrEqual(2);

    const above = page.locator('section[data-repository="dotfiles"] article a').first();
    await above.evaluate((link, under) => link.ownerDocument.documentElement.scrollBy(0, link.getBoundingClientRect().y - under), header.y + 10);
    await above.focus();
    await expect.poll(async () => (await boxOf(above)).y).toBeGreaterThanOrEqual(header.y + header.height);

    await page.goto('/next/board#lane-hud');
    await expect.poll(async () => (await boxOf(page.locator('section[data-repository="hud"] h2'))).y).toBeGreaterThanOrEqual(header.y + header.height);
  });
}

test('given the Board under /next grouped by Spec, when a spec band address is opened 3840 wide, then the band lands below the pinned column headers', async ({ dashboard, page }) => {
  for (const repository of ['dotfiles', 'forge', 'hud']) {
    seed(dashboard.store, tickets(1, 4, { parent: { number: 440, title: 'Live updates', url: 'https://github.com/rameezk/forge/issues/440' } }), { repository });
  }
  await page.setViewportSize({ width: 3840, height: 700 });

  await page.goto('/next/board?group=spec#lane-forge-spec-440');

  const header = await boxOf(page.locator('[data-column-header="blocked"]'));
  await expect.poll(async () => (await boxOf(page.locator('#lane-forge-spec-440 [data-band-head]'))).y).toBeGreaterThanOrEqual(header.y + header.height);
});

const blockedFarAhead = [...tickets(1, 30, { blocked: true }), ...tickets(100, 2, { forHuman: true }), ticket(200)];

test('given far more tickets in Blocked than in any other stage, when the Board under /next is opened 3840 wide, then Blocked is double width with its cards two across', async ({ dashboard, page }) => {
  seed(dashboard.store, blockedFarAhead);

  await openBoard(page);

  const single = await widthOf(page.locator('[data-column="ready-for-human"]'));
  for (const blocked of [page.locator('[data-column="blocked"]'), page.locator('[data-column-header="blocked"]')]) {
    expect(Math.abs((await widthOf(blocked)) / single - 2)).toBeLessThan(0.05);
  }
  for (const stage of STAGES.filter((stage) => stage !== 'blocked')) expect(Math.abs((await widthOf(page.locator(`[data-column="${stage}"]`))) - single)).toBeLessThan(2);

  const cards = page.locator('[data-column="blocked"] article').filter({ visible: true });
  const [first, second, third] = await Promise.all([0, 1, 2].map((index) => boxOf(cards.nth(index))));
  expect(second!.y).toBe(first!.y);
  expect(second!.x).toBeGreaterThan(first!.x + first!.width);
  expect(third!.x).toBe(first!.x);
  expect(await sidewaysOverflow(page.locator('[data-board]'))).toBe(0);
  expect(await sidewaysOverflow(page.locator('html'))).toBe(0);
});

test('given far more tickets in Blocked than in any other stage, spread thinly over many repositories, when the Board under /next is opened 3840 wide, then Blocked is double width', async ({ dashboard, page }) => {
  for (const repository of ['dotfiles', 'forge', 'hud']) {
    seed(dashboard.store, tickets(1, 4, { blocked: true }), { repository });
  }

  await openBoard(page);

  expect(await widthOf(page.locator('[data-column-header="blocked"]'))).toBeGreaterThan(1.9 * (await widthOf(page.locator('[data-column-header="done"]'))));
});

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  const expectReadingOrder = async (column: Locator) => {
    const stops = column.locator('[data-card-link], summary').filter({ visible: true });
    const boxes = await Promise.all((await stops.all()).map(async (stop) => boxOf(stop.locator('xpath=ancestor-or-self::*[self::article or self::summary][1]'))));
    for (let index = 1; index < boxes.length; index += 1) {
      const [before, after] = [boxes[index - 1]!, boxes[index]!];
      expect(after.y > before.y || (after.y === before.y && after.x > before.x)).toBe(true);
    }
  };

  test('given a double width column, when the Board under /next is opened 3840 wide, then it shows twice as many cards before "Show all", which opens the rest, in the order they are read', async ({ dashboard, page }) => {
    seed(dashboard.store, blockedFarAhead);

    await openBoard(page);

    const column = page.locator('[data-column="blocked"]');
    const cards = column.locator('article').filter({ visible: true });
    const summary = column.locator('summary');
    await expect(cards).toHaveCount(8);
    await expect(summary).toHaveText(/Show all 30\s+22 more/, { useInnerText: true });
    expect(Math.abs((await widthOf(summary)) - (await widthOf(column)))).toBeLessThan(30);
    await expectReadingOrder(column);

    await summary.click();

    await expect(cards).toHaveCount(30);
    await expect(column.getByText('Show fewer')).toBeVisible();
    await expectReadingOrder(column);

    await page.setViewportSize({ width: 1728, height: 1000 });
    await expectReadingOrder(column);
    await summary.click();
    await expect(cards).toHaveCount(4);
    await expect(summary).toHaveText(/Show all 30\s+26 more/, { useInnerText: true });
  });

  test('given a busy Done column, when the Board under /next is opened 3840 wide and its "Show all" is opened, then its rows run two across without a gap', async ({ dashboard, page }) => {
    const closed = Array.from({ length: 14 }, (_, index) => ({ number: 300 + index, title: `Closed ${index}`, url: `https://github.com/rameezk/forge/issues/${300 + index}`, parent: null, createdAt: NOW, closedAt: new Date(Date.now() - index).toISOString(), forHuman: false }));
    seed(dashboard.store, [], { closed });

    await openBoard(page);

    const column = page.locator('[data-column="done"]');
    const rows = column.locator('article').filter({ visible: true });
    const expectPairs = async (count: number) => {
      await expect(rows).toHaveCount(count);
      const boxes = await Promise.all((await rows.all()).map(boxOf));
      for (let index = 0; index + 1 < boxes.length; index += 2) expect(boxes[index + 1]!.y).toBe(boxes[index]!.y);
    };

    await expectPairs(10);
    await column.locator('summary').click();
    await expectPairs(14);
  });

  test('given a double width column with no more cards than it has room for, when the Board under /next is opened 3840 wide, then every card shows and there is no "Show all"', async ({ dashboard, page }) => {
    seed(dashboard.store, tickets(1, 7, { blocked: true }));

    await openBoard(page);

    await expect(page.locator('[data-column="blocked"] article').filter({ visible: true })).toHaveCount(7);
    await expect(page.locator('[data-column="blocked"] summary')).toBeHidden();
  });
});
