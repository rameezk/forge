import type { Locator } from '@playwright/test';
import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const LONG_TITLE = 'A ticket whose title keeps going so that it needs far more than four lines on a card, whatever the width of the column or of the phone it is read on, and then goes on further still to be sure that the clamp has something to cut away at the end of the fourth line';

const ticket = (number: number, fields: Partial<Ticket> = {}): Ticket => ({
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
  ...fields,
});

const seed = (store: Store) =>
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: '2026-09-28T10:00:00.000Z',
    requests: [],
    closed: [],
    tickets: [
      ticket(1, { title: LONG_TITLE, blocked: true, blockedBy: [{ github: 'rameezk/a-repository-with-a-very-long-name-indeed', number: 12345, url: 'https://github.com/rameezk/a-repository-with-a-very-long-name-indeed/issues/12345' }] }),
      ticket(2, { forHuman: true }),
      ticket(3),
    ],
  });

const boxOf = async (locator: Locator) => (await locator.boundingBox())!;

const sidewaysOverflow = (locator: Locator) => locator.evaluate((element) => element.scrollWidth - element.clientWidth);

for (const [width, height] of [[393, 852], [1728, 1000]] as const) {
  test(`given a title that runs past four lines, when the Board under /next is opened ${width} wide, then the card starts with it, cut off after four lines`, async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.setViewportSize({ width, height });
    await page.goto('/next/board');

    const card = page.locator('article[data-ticket="1"]');
    const title = card.locator('[data-card-title]');
    const lineHeight = await title.evaluate((element) => Number.parseFloat((globalThis as unknown as { getComputedStyle: (node: unknown) => { lineHeight: string } }).getComputedStyle(element).lineHeight));
    const shown = await boxOf(title);

    expect(Math.round(shown.height)).toBe(Math.round(lineHeight * 4));
    expect(await title.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
    expect(shown.y - (await boxOf(card)).y).toBeLessThan(14);
  });
}

test('given tickets in three stages, when the Board under /next is opened on a phone, then the lane lists those stages from top to bottom and nothing scrolls sideways', async ({ dashboard, page }) => {
  seed(dashboard.store);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/next/board');

  const lane = page.locator('section[data-repository="forge"]');
  const stages = lane.getByRole('heading', { level: 3 });
  await expect(stages).toHaveText(['Blocked', 'Ready for human', 'Ready for agent']);
  const boxes = await Promise.all((await stages.all()).map(boxOf));
  expect(boxes.map(({ y }) => y)).toEqual(boxes.map(({ y }) => y).toSorted((a, b) => a - b));
  expect(new Set(boxes.map(({ y }) => y)).size).toBe(3);
  await expect(page.locator('[data-column-header]').first()).toBeHidden();
  expect(await sidewaysOverflow(page.locator('html'))).toBe(0);
  expect(await sidewaysOverflow(page.locator('[data-board]'))).toBe(0);
});

test('given the Board under /next on a laptop, when it is opened, then the nine column headers sit in one row, the board fits the screen and a lane collapses and stays collapsed', async ({ dashboard, page }) => {
  seed(dashboard.store);
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.goto('/next/board');

  const headers = page.locator('[data-column-header]');
  await expect(headers).toHaveCount(9);
  expect(new Set(await Promise.all((await headers.all()).map(async (header) => (await boxOf(header)).y))).size).toBe(1);
  expect(await page.locator('html').evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);

  const lane = page.locator('section[data-repository="forge"]');
  await lane.getByRole('button', { name: /forge/ }).click({ position: { x: 20, y: 20 } });
  await expect(lane.locator('article').first()).toBeHidden();
  await expect(lane.locator('[data-lane-count="blocked"]')).toHaveText('Blocked 1');
  await page.reload();
  await expect(lane.locator('article').first()).toBeHidden();
});

test('given a card with a pull request, when the operator clicks the card away from its links, then the pull request opens', async ({ context, dashboard, page }) => {
  seed(dashboard.store);
  await context.route('https://github.com/**', (route) => route.fulfill({ body: 'github' }));
  await page.goto('/next/board');

  const opened = context.waitForEvent('page');
  const card = page.locator('article[data-ticket="3"]');
  const box = await boxOf(card);
  await card.click({ position: { x: box.width - 8, y: box.height - 8 } });

  await expect(await opened).toHaveURL('https://github.com/rameezk/forge/issues/3');
});

for (const width of [1024, 1728] as const) {
  test(`given a second lane far down the board ${width} wide, when its lane address is opened, then the lane name shows below the column headers`, async ({ dashboard, page }) => {
    for (const repository of ['almanac', 'forge']) {
      dashboard.store.frontier.replaceFrontier({ repository, github: `rameezk/${repository}`, polledAt: '2026-09-28T10:00:00.000Z', requests: [], closed: [], tickets: Array.from({ length: 12 }, (_, index) => ticket(index + 1)) });
    }
    await page.setViewportSize({ width, height: 800 });

    await page.goto('/next/board#lane-forge');

    const head = await boxOf(page.locator('[data-column-header="to-refine"]'));
    await expect(page.locator('section[data-repository="forge"] h2')).toBeInViewport();
    expect((await boxOf(page.locator('section[data-repository="forge"] h2'))).y).toBeGreaterThanOrEqual(head.y + head.height);
  });
}

test('given a title cut off on a card, when the operator hovers it, then its tooltip gives the whole title and a click still opens the ticket', async ({ context, dashboard, page }) => {
  seed(dashboard.store);
  await context.route('https://github.com/**', (route) => route.fulfill({ body: 'github' }));
  await page.goto('/next/board');
  const title = page.locator('article[data-ticket="1"] [data-card-title]');
  const { x, y } = await boxOf(title);

  const tooltip = await page.evaluate(([left, top]) => (globalThis as unknown as { document: { elementFromPoint: (a: number, b: number) => { closest: (selector: string) => { getAttribute: (name: string) => string } | null } } }).document.elementFromPoint(left!, top!).closest('[title]')?.getAttribute('title') ?? null, [x + 5, y + 5]);
  expect(tooltip).toBe(LONG_TITLE);

  const opened = context.waitForEvent('page');
  await title.click({ position: { x: 5, y: 5 } });
  await expect(await opened).toHaveURL('https://github.com/rameezk/forge/issues/1');
});
