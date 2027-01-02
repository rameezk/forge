import type { Store, Ticket } from '@forge/shared';
import type { Page } from '@playwright/test';
import { expect, test } from './dashboard.ts';

const url = (number: number): string => `https://github.com/rameezk/forge/issues/${number}`;

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: url(number),
  parent: null,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...overrides,
});

const numbers = (from: number, count: number): number[] => Array.from({ length: count }, (_, index) => from + index);

const seedRepository = (store: Store, repository: string, requests: number): void => {
  const now = new Date().toISOString();
  store.frontier.replaceFrontier({
    repository,
    github: `rameezk/${repository}`,
    polledAt: now,
    requests: numbers(500, requests).map((number) => ({ number, title: `Request ${number}`, url: url(number), createdAt: now, assignees: [] })),
    tickets: numbers(100, 30).map((number) => ticket(number)),
    closed: numbers(300, 30).map((number) => ({ number, title: `Closed ${number}`, url: url(number), parent: null, createdAt: now, closedAt: now, forHuman: false })),
  });
};

const seed = (store: Store): void => {
  seedRepository(store, 'forge', 30);
  for (const index of numbers(1, 30)) {
    store.frontier.replaceFrontier({ repository: `sample-${index}`, github: `rameezk/sample-${index}`, polledAt: new Date().toISOString(), requests: [], tickets: [], closed: [] });
  }
};

const sidewaysOverflow = (page: Page) => page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth);

const downwardOverflow = (page: Page) => page.locator('html').evaluate((element) => element.scrollHeight - element.clientHeight);

const parts = (page: Page) => [
  page.getByRole('region', { name: 'Summary' }),
  page.getByRole('region', { name: 'Needs you' }),
  page.getByRole('region', { name: 'Running, then waiting for a slot' }),
  page.getByRole('region', { name: 'Done', exact: true }),
];

const PANES = ['summary', 'needs-you', 'with-forge', 'landed'] as const;

const scroller = (page: Page, pane: (typeof PANES)[number]) =>
  page.locator(pane === 'summary' ? '[data-pane="summary"]' : `[data-pane="${pane}"] [data-pane-body]`);

for (const [width, height, layout] of [[393, 852, 'phone'], [1728, 1000, 'laptop'], [2399, 1200, 'laptop'], [2400, 1200, 'ultrawide'], [3840, 1500, 'ultrawide']] as const) {
  test(`given the Overview, when it is opened ${width} wide, then the ${layout} layout shows and nothing scrolls sideways`, async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.setViewportSize({ width, height });
    await page.goto('/next');

    const boxes = [];
    for (const part of parts(page)) boxes.push((await part.boundingBox())!);

    for (const [index, box] of boxes.slice(1).entries()) {
      const before = boxes[index]!;
      if (layout === 'ultrawide') {
        expect(box.x).toBeGreaterThanOrEqual(before.x + before.width);
        expect(box.y).toBeLessThan(height);
      } else {
        expect(box.y).toBeGreaterThanOrEqual(before.y + before.height);
      }
    }
    await expect(page.getByRole('table')).toBeVisible({ visible: layout !== 'phone' });
    await expect(page.getByText('By repository')).toBeVisible({ visible: layout === 'phone' });
    await expect(page.getByRole('heading', { name: 'With forge' })).toBeVisible({ visible: layout === 'ultrawide' });
    expect(await sidewaysOverflow(page)).toBe(0);
    if (layout === 'ultrawide') {
      for (const pane of PANES) expect([pane, await scroller(page, pane).evaluate((element) => element.scrollWidth - element.clientWidth)]).toEqual([pane, 0]);
      expect(await downwardOverflow(page)).toBe(0);
    } else {
      expect(await downwardOverflow(page)).toBeGreaterThan(0);
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/after-${width}.png` });
  });
}

const scrollTops = async (page: Page): Promise<number[]> => Promise.all(PANES.map((pane) => scroller(page, pane).evaluate((element) => element.scrollTop)));

const openOverfull = async (page: Page, store: Store): Promise<void> => {
  seed(store);
  await page.setViewportSize({ width: 3840, height: 700 });
  await page.goto('/next');
  for (const name of ['To refine', 'Done']) {
    await page.getByRole('region', { name, exact: true }).getByText('Show all 30').click();
  }
};

const wheelEachPane = async (page: Page): Promise<number[]> => {
  for (const [index, pane] of PANES.entries()) {
    await scroller(page, pane).hover();
    await page.mouse.wheel(0, 120 + index * 40);
    await expect.poll(async () => (await scrollTops(page))[index]).toBe(120 + index * 40);
  }
  return scrollTops(page);
};

test('given more tickets than fit 3840 wide, when the operator scrolls one pane after another, then each moves by itself and the page does not move', async ({ dashboard, page }) => {
  await openOverfull(page, dashboard.store);
  expect(await downwardOverflow(page)).toBe(0);
  expect(await scrollTops(page)).toEqual([0, 0, 0, 0]);

  expect(await wheelEachPane(page)).toEqual([120, 160, 200, 240]);

  expect(await page.locator('html').evaluate((element) => element.scrollTop)).toBe(0);
  expect(await downwardOverflow(page)).toBe(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/scrolled-3840.png` });
});

test('given every pane scrolled down, when a live update arrives, then each pane is where the operator left it', async ({ dashboard, page }) => {
  await openOverfull(page, dashboard.store);
  const left = await wheelEachPane(page);

  seedRepository(dashboard.store, 'forge', 31);
  dashboard.store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['its default branch does not require an approving review'] });

  await expect(page.getByRole('heading', { name: '31 things need you' })).toBeAttached();
  await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
  expect(await scrollTops(page)).toEqual(left);
});

for (const [width, height] of [[2400, 1200], [3840, 1500]] as const) {
  test(`given the Overview ${width} wide grouped by Repository, when more tickets than fit are shown, then the screen fits and the list scrolls beside the summary`, async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.setViewportSize({ width, height });
    await page.goto('/next?group=repository');
    await page.getByRole('region', { name: 'Tickets', exact: true }).getByText(/^Show all/).first().click();

    const summary = (await page.getByRole('region', { name: 'Summary' }).boundingBox())!;
    const tickets = (await page.getByRole('region', { name: 'Tickets', exact: true }).boundingBox())!;
    const heading = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    const groupBy = (await page.getByRole('navigation', { name: 'Group by' }).boundingBox())!;
    const list = page.locator('[data-pane="tickets"] [data-pane-body]');

    expect(tickets.x).toBeGreaterThanOrEqual(summary.x + summary.width);
    expect(groupBy.y).toBeGreaterThanOrEqual(heading.y + heading.height);
    expect(groupBy.y + groupBy.height).toBeLessThanOrEqual(summary.y);
    expect(await sidewaysOverflow(page)).toBe(0);
    expect(await downwardOverflow(page)).toBe(0);
    await list.hover();
    await page.mouse.wheel(0, 120);
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(120);
    expect(await downwardOverflow(page)).toBe(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/grouped-${width}.png` });
  });
}

test('given the grouped list scrolled down 3840 wide, when a live update arrives, then the list is where the operator left it', async ({ dashboard, page }) => {
  seed(dashboard.store);
  await page.setViewportSize({ width: 3840, height: 700 });
  await page.goto('/next?group=repository');
  await page.getByRole('region', { name: 'Tickets', exact: true }).getByText(/^Show all/).first().click();
  const list = page.locator('[data-pane="tickets"] [data-pane-body]');
  await list.hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(120);

  seedRepository(dashboard.store, 'forge', 31);

  await expect(page.getByRole('heading', { name: '31 things need you' })).toBeAttached();
  expect(await list.evaluate((element) => element.scrollTop)).toBe(120);
});

test('given the Overview 3840 wide, when the operator searches, then the panes list only what matches and a search for nothing says so across them', async ({ dashboard, page }) => {
  seed(dashboard.store);
  await page.setViewportSize({ width: 3840, height: 1500 });
  const timelineRows = page.locator('[data-timeline-row]');
  await page.goto('/next');
  await expect(timelineRows).not.toHaveCount(0);

  await page.goto('/next?find=529');
  await expect(timelineRows).toHaveCount(0);
  const needsYou = page.getByRole('region', { name: 'Needs you' });

  await expect(page.getByRole('article')).toHaveCount(await needsYou.getByRole('article').count());
  await expect(needsYou.getByRole('article')).toHaveCount(1);

  await page.goto('/next?find=nowhere');
  const summary = (await page.getByRole('region', { name: 'Summary' }).boundingBox())!;
  const message = (await page.getByText('Nothing matches “nowhere”.').boundingBox())!;

  expect(message.x).toBeGreaterThanOrEqual(summary.x + summary.width);
  expect(message.x + message.width).toBeGreaterThan(3840 - 40);
  expect(await sidewaysOverflow(page)).toBe(0);
  expect(await downwardOverflow(page)).toBe(0);
});
