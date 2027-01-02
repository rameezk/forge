import type { Locator } from '@playwright/test';
import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const spec = (number: number, title: string) => ({ number, title, url: `https://github.com/rameezk/forge/issues/${number}` });

const LONG_SPEC = 'Dashboard redesign: an Overview, an activity strip and layouts for phone, laptop and ultrawide';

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
    tickets: [ticket(1, { parent: spec(440, LONG_SPEC), forHuman: true }), ticket(2, { parent: spec(455, 'Live updates') }), ticket(3)],
  });

const boxOf = async (locator: Locator) => (await locator.boundingBox())!;

const sidewaysOverflow = (locator: Locator) => locator.evaluate((element) => element.scrollWidth - element.clientWidth);

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  test('given the Board under /next, when Spec is chosen and the address is opened again, then the Board is grouped by Spec', async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.goto('/next/board');

    await page.getByRole('navigation', { name: 'Group by' }).getByRole('link', { name: 'Spec' }).click();
    await expect(page).toHaveURL(/\/next\/board\?group=spec$/);

    await page.goto(page.url());
    await expect(page.locator('[data-band-head]')).toHaveText([/#440/, /#455/, /No spec/]);
    await expect(page.getByRole('link', { name: 'Spec', exact: true })).toHaveAttribute('aria-current', 'true');
  });
});

test('given the Board under /next grouped by Spec on a laptop, when it is opened, then every band keeps the column headers\' columns and a lane collapses with its bands', async ({ dashboard, page }) => {
  seed(dashboard.store);
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.goto('/next/board?group=spec');

  const lefts = (columns: Locator) => columns.evaluateAll((elements) => elements.map((element) => Math.round((element as unknown as { getBoundingClientRect: () => { x: number } }).getBoundingClientRect().x)));
  await expect(page.locator('[data-spec-band]')).toHaveCount(3);
  const headers = await lefts(page.locator('[data-column-header]'));
  for (const band of await page.locator('[data-spec-band]').all()) expect(await lefts(band.locator('[data-column]'))).toEqual(headers);
  expect(await page.locator('html').evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);

  const lane = page.locator('section[data-repository="forge"]');
  await lane.getByRole('button', { name: /forge/ }).click({ position: { x: 20, y: 20 } });
  await expect(lane.locator('[data-spec-band]').first()).toBeHidden();
  await expect(lane.locator('[data-band-head]').first()).toBeHidden();
});

test('given the Board under /next grouped by Spec on a phone, when it is opened, then each band lists only its own stages under its spec and nothing scrolls sideways', async ({ dashboard, page }) => {
  seed(dashboard.store);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/next/board?group=spec');

  const bands = page.locator('[data-spec-band]');
  await expect(bands).toHaveCount(3);
  const first = bands.first();
  await expect(first.getByRole('heading', { level: 3 })).toHaveText(['Ready for human']);
  expect((await boxOf(first.getByRole('heading', { level: 3 }))).y).toBeGreaterThan((await boxOf(first.locator('[data-band-head]'))).y);
  expect(await sidewaysOverflow(page.locator('html'))).toBe(0);
  expect(await sidewaysOverflow(page.locator('[data-board]'))).toBe(0);
});

test('given an opened "Show all" under one spec, when a live update adds a spec above it, then it stays open under its own spec and the new one is closed', async ({ dashboard, page }) => {
  const sevenUnder = (number: number, from: number) => Array.from({ length: 7 }, (_, index) => ticket(from + index, { parent: spec(number, `Spec ${number}`), blocked: true }));
  const replace = (tickets: Ticket[]) => dashboard.store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-28T10:00:00.000Z', requests: [], closed: [], tickets });
  replace(sevenUnder(455, 10));
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.goto('/next/board?group=spec');
  await page.locator('[data-spec-band="455"]').getByText('Show all 7').click();

  replace([...sevenUnder(440, 20), ...sevenUnder(455, 10)]);

  await expect(page.locator('[data-spec-band]')).toHaveCount(2);
  await expect(page.locator('[data-spec-band="455"] article').filter({ visible: true })).toHaveCount(7);
  await expect(page.locator('[data-spec-band="440"] article').filter({ visible: true })).toHaveCount(4);
});
