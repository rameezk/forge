import type { Locator, Page } from '@playwright/test';
import type { BoxSample, Store } from '@forge/shared';
import { expect, test } from './dashboard.ts';

test.use({ viewport: { width: 1728, height: 1000 }, colorScheme: 'light' });

const fontsReady = (page: Page) => page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready);

const boxOf = async (locator: Locator) => (await locator.boundingBox())!;

const sidewaysOverflow = (page: Page) => page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth);

const expectRail = async (page: Page, width: number, height: number) => {
  const head = await boxOf(page.getByRole('banner'));
  const foot = await boxOf(page.getByRole('contentinfo'));
  expect({ x: head.x, y: head.y, width: head.width }).toEqual({ x: 0, y: 0, width });
  expect({ x: foot.x, width: foot.width, bottom: foot.y + foot.height }).toEqual({ x: 0, width, bottom: height });
  expect(head.height).toBeLessThanOrEqual(foot.y);
};

test('given the current Board and a light appearance, when the operator follows the switch and back, then /next is dark in between', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try the new UI' }).click();
  await expect(page).toHaveURL('/next/board');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Overview' }).click();

  await expect(page).toHaveURL('/next');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('0 things need you');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(15, 17, 21)');
  await expect(page.getByRole('banner')).toHaveCSS('background-color', 'rgb(23, 26, 32)');
  await expect(page.getByRole('contentinfo')).toHaveCSS('background-color', 'rgb(23, 26, 32)');

  await page.getByRole('link', { name: 'Back to the current UI' }).click();
  await expect(page).toHaveURL('/');
});

for (const [width, height, rail] of [[1728, 1000, 216], [3840, 1500, 240]] as const) {
  test(`given /next at ${width} wide with a long page, when it is scrolled, then the rail stays in view and the band scrolls with the page`, async ({ dashboard, page }) => {
    dashboard.setDeployStatus({ error: Array.from({ length: 200 }, (_, line) => `line ${line}`).join('\n') });
    await page.setViewportSize({ width, height });
    await page.goto('/next');
    await expectRail(page, rail, height);

    await page.mouse.move(width / 2, height / 2);
    await page.mouse.wheel(0, 100_000);

    await expect.poll(async () => (await boxOf(page.locator('[data-attention-band]'))).y).toBeLessThan(-1000);
    await expectRail(page, rail, height);
    await expect(page.getByRole('link', { name: 'Back to the current UI' })).toBeInViewport();
    expect(await sidewaysOverflow(page)).toBe(0);
  });
}

test('given /next, when the operator tabs to a link, then its focus ring is the text colour', async ({ page }) => {
  await page.goto('/next');

  await page.keyboard.press('Tab');

  await expect(page.locator(':focus')).toHaveCSS('outline', '2px solid rgb(236, 238, 242)');
});

test("given /next is open, when a managed repository's poll fails, then the band shows it without a reload", async ({ dashboard, page }) => {
  await page.goto('/next');
  await expect(page.getByRole('status')).toHaveText('Live');
  await page.evaluate(() => {
    (globalThis as unknown as { unreloaded: boolean }).unreloaded = true;
  });
  await expect(page.locator('[data-attention-band]')).toHaveCount(0);

  dashboard.store.frontier.recordFrontierError({ repository: 'forge', github: 'rameezk/forge', message: 'GitHub answered 401', failedAt: new Date().toISOString() });

  await expect(page.locator('[data-attention-band]')).toContainText('rameezk/forge: last poll failed');
  expect(await page.evaluate(() => (globalThis as unknown as { unreloaded?: boolean }).unreloaded)).toBe(true);
});

test('given a browser with no access to any other host, when /next is opened, then its text is set in the JetBrains Mono the dashboard serves', async ({ baseURL, dashboard, page }) => {
  const elsewhere: string[] = [];
  await page.route((url) => url.origin !== baseURL, (route) => {
    elsewhere.push(route.request().url());
    return route.abort();
  });
  dashboard.setDeployStatus({ forge: '0123456789abcdef0123456789abcdef01234567' });

  await page.goto('/next');
  await fontsReady(page);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  for (const selector of ['h1', '[data-menu-bar] a', '[data-rail-foot] code']) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    expect(fonts.map(({ familyName, isCustomFont }) => [familyName, isCustomFont]), selector).toEqual([['JetBrains Mono', true]]);
  }
  expect(elsewhere).toEqual([]);
});

test('given a deploy error naming a flag, when /next is opened, then its two hyphens are drawn as two separate hyphens', async ({ dashboard, page }) => {
  dashboard.setDeployStatus({ error: 'git push --force was refused' });
  await page.goto('/next');
  await fontsReady(page);
  const command = page.getByText('git push --force was refused', { exact: true });
  const drawn = await command.screenshot();

  await command.evaluate((element) => {
    element.innerHTML = element.textContent!.replaceAll('-', '<span style="display:inline-block">-</span>');
  });

  expect(drawn.equals(await command.screenshot())).toBe(true);
});

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  test("given a managed repository's poll has failed, when /next is reloaded, then the band shows it", async ({ dashboard, page }) => {
    await page.goto('/next');
    await expect(page.locator('[data-attention-band]')).toHaveCount(0);
    dashboard.store.frontier.recordFrontierError({ repository: 'forge', github: 'rameezk/forge', message: 'GitHub answered 401', failedAt: new Date().toISOString() });

    await page.reload();

    await expect(page.locator('[data-attention-band]')).toContainText('rameezk/forge: last poll failed');
  });
});

for (const [width, height] of [[393, 852], [1023, 800]] as const) {
  test(`given /next ${width} wide, when it is opened, then the page tabs sit under the logo row and the footer ends the page, with no rail`, async ({ dashboard, page }) => {
    dashboard.setDeployStatus({ forge: 'a'.repeat(40), upstream: 'rameezk/forge', behind: 0 });
    await page.setViewportSize({ width, height });
    await page.goto('/next');

    const header = page.getByRole('banner');
    const logoRow = await boxOf(header.getByRole('link', { name: 'Forge', exact: true }));
    const tabs = await Promise.all(['Overview', 'Board', 'Queue', 'Workloads', 'Insights'].map((name) => boxOf(header.getByRole('link', { name, exact: true }))));
    expect(new Set(tabs.map((tab) => tab.y)).size).toBe(1);
    expect(tabs[0]!.y).toBeGreaterThanOrEqual(logoRow.y + logoRow.height);
    expect(tabs.map((tab) => tab.x)).toEqual(tabs.map((tab) => tab.x).toSorted((a, b) => a - b));
    expect(tabs.at(-1)!.x + tabs.at(-1)!.width).toBeLessThanOrEqual(width);
    await expect(header.getByRole('link', { name: 'Delivery' })).toBeHidden();

    const footer = page.getByRole('contentinfo');
    const foot = await boxOf(footer);
    const pageHeight = await page.locator('html').evaluate((element) => element.scrollHeight);
    expect({ x: foot.x, width: foot.width, bottom: foot.y + foot.height }).toEqual({ x: 0, width, bottom: pageHeight });
    expect(foot.y).toBeGreaterThanOrEqual((await boxOf(page.getByRole('main'))).y);
    await expect(footer).toContainText('Times in UTC');
    await expect(footer.getByRole('link', { name: 'aaaaaaa' })).toBeVisible();
    await expect(footer.getByRole('link', { name: 'Back to the current UI' })).toBeVisible();
    expect((await boxOf(page.getByRole('main'))).width).toBe(width);
    expect(await sidewaysOverflow(page)).toBe(0);
  });
}

test('given /next 1024 wide, when it is opened, then the rail shows down the side in place of the tabs', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto('/next');

  await expectRail(page, 216, 800);
  const pages = await Promise.all(['Overview', 'Board', 'Insights', 'Delivery'].map((name) => boxOf(page.getByRole('link', { name, exact: true }))));
  expect(new Set(pages.map((link) => link.y)).size).toBe(4);
  expect((await boxOf(page.getByRole('main'))).x).toBe(216);
  expect(await sidewaysOverflow(page)).toBe(0);
});

const startWorkloads = (store: Store) => {
  for (const number of [4, 5]) {
    const now = new Date().toISOString();
    const title = `A ticket title long enough that the strip has to cut it off, number ${number}`;
    store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: now, closed: [], requests: [], tickets: [] });
    store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, now, 10, null, { title, spec: null });
  }
};

const longPage = (dashboard: { setDeployStatus: (status: { error: string }) => void }) =>
  dashboard.setDeployStatus({ error: Array.from({ length: 200 }, (_, line) => `line ${line}`).join('\n') });

const scrollToEnd = async (page: Page, width: number, height: number) => {
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(0, 100_000);
  await expect.poll(async () => (await boxOf(page.locator('[data-attention-band]'))).y).toBeLessThan(-1000);
};

for (const [width, height, rail] of [[1024, 800, 216], [1728, 1000, 216], [3840, 1500, 240]] as const) {
  test(`given /next at ${width} wide with a long page and an attention item, when it is scrolled down, then the strip stays in view and the band scrolls away`, async ({ dashboard, page }) => {
    startWorkloads(dashboard.store);
    longPage(dashboard);
    await page.setViewportSize({ width, height });
    await page.goto('/next');
    const strip = page.getByRole('region', { name: 'What forge is doing now' });
    const pinned = await boxOf(strip);
    expect({ x: pinned.x, y: pinned.y, width: pinned.width }).toEqual({ x: rail, y: 0, width: width - rail });
    expect((await boxOf(page.locator('[data-attention-band]'))).y).toBe(pinned.height);

    await scrollToEnd(page, width, height);

    expect(await boxOf(strip)).toEqual(pinned);
    for (const part of ['[data-running-limit]', '[data-running-workload]', '[data-review-limit]', '#live']) {
      await expect(strip.locator(part).last()).toBeInViewport({ ratio: 1 });
    }
    expect(await sidewaysOverflow(page)).toBe(0);
  });
}

test('given /next on a phone with a long page, when it is scrolled down, then the limits line scrolls away and the logo row and the page tabs stay in view', async ({ dashboard, page }) => {
  startWorkloads(dashboard.store);
  longPage(dashboard);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/next');
  const header = page.getByRole('banner');
  const logo = header.getByRole('link', { name: 'Forge', exact: true });
  const tabs = header.getByRole('navigation', { name: 'Main' });
  const limits = [page.locator('[data-running-limit]'), page.locator('[data-review-limit]'), page.locator('#live')];
  const [logoAt, tabsAt] = [await boxOf(logo), await boxOf(tabs)];
  expect(logoAt.y).toBeLessThan(logoAt.height);
  const line = await Promise.all(limits.map(boxOf));
  for (const box of line) {
    expect(box.y).toBeGreaterThanOrEqual(logoAt.y + logoAt.height);
    expect(box.y + box.height).toBeLessThanOrEqual(tabsAt.y);
  }
  expect(new Set(line.map((box) => Math.round(box.y + box.height / 2))).size).toBe(1);
  await expect(page.locator('[data-running-workload]').first()).toBeHidden();
  expect(await sidewaysOverflow(page)).toBe(0);

  await scrollToEnd(page, 393, 852);

  for (const limit of limits) await expect(limit).not.toBeInViewport();
  const counts = page.locator('[data-activity-strip] a[href^="/next#"]');
  await expect(counts).toHaveCount(3);
  for (const count of await counts.all()) await expect(count).toBeInViewport({ ratio: 1 });
  await expect(logo).toBeInViewport({ ratio: 1 });
  await expect(tabs).toBeInViewport({ ratio: 1 });
  expect((await boxOf(logo)).y).toBe(logoAt.y);
  expect((await boxOf(tabs)).y).toBe(logoAt.height);
});

test('given /next on a phone, when the operator follows the deploy failure mark in the footer, then the error lands below the pinned rows', async ({ dashboard, page }) => {
  dashboard.setDeployStatus({ forge: 'a'.repeat(40), error: 'building the system failed' });
  dashboard.store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: Array.from({ length: 60 }, (_, rule) => `rule ${rule}`), checkedAt: new Date().toISOString() });
  await page.setViewportSize({ width: 393, height: 300 });
  await page.goto('/next');

  await page.getByRole('link', { name: 'deploy failed' }).click();

  const tabs = await boxOf(page.getByRole('navigation', { name: 'Main' }));
  await expect(page).toHaveURL('/next#deploy-error');
  expect((await boxOf(page.locator('#deploy-error'))).y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
});

const boxSample = (fields: Partial<BoxSample> = {}): BoxSample => ({
  sampledAt: new Date().toISOString(),
  workloadMemory: { usedBytes: 5.9 * 1024 ** 3, limitBytes: 6.1 * 1024 ** 3 },
  memory: null,
  cpuTotals: null,
  cpu: 1,
  nixMemoryBytes: null,
  killTotals: null,
  killedCommands: 0,
  killedBuilds: 0,
  cpus: null,
  disk: { space: 0.09, inodes: 0.13 },
  ...fields,
});

const meterTracks = async (page: Page) => {
  const boxes = await Promise.all((await page.getByRole('contentinfo').locator('[data-reading] [data-meter]').all()).map(boxOf));
  return { count: boxes.length, starts: new Set(boxes.map((box) => box.x)).size, widths: new Set(boxes.map((box) => box.width)).size, shortest: Math.min(...boxes.map((box) => box.width)) };
};

const expectEvenMeters = async (page: Page) => {
  const { shortest, ...tracks } = await meterTracks(page);
  expect(tracks).toEqual({ count: 4, starts: 1, widths: 1 });
  expect(shortest).toBeGreaterThanOrEqual(30);
};

const readingValues = (page: Page) => page.getByRole('contentinfo').locator('[data-reading] [data-value]');

test('given samples on a phone, when /next is opened, then the page footer holds the four readings', async ({ dashboard, page }) => {
  dashboard.store.box.recordSample(boxSample());
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/next');

  await expect(readingValues(page)).toHaveText(['100%', '5.9/6.1 GiB', '9% free', '13% free']);
  for (const value of await readingValues(page).all()) await expect(value).toBeVisible();
  await expectEvenMeters(page);
  expect(await sidewaysOverflow(page)).toBe(0);
});

for (const [width, height, rail] of [[1024, 700, 216], [1728, 1000, 216], [3840, 1500, 240]] as const) {
  test(`given samples and the forge commit ${width} wide, when /next is opened, then the foot of the rail shows every reading in its colour without scrolling`, async ({ dashboard, page }) => {
    dashboard.store.box.recordSample(boxSample());
    dashboard.setDeployStatus({ forge: 'a'.repeat(40), upstream: 'rameezk/forge', upstreamHead: 'b'.repeat(40), behind: 3, error: 'building the system failed' });
    await page.setViewportSize({ width, height });
    await page.goto('/next');
    await fontsReady(page);

    await expectRail(page, rail, height);
    await expectEvenMeters(page);
    const values = await readingValues(page).all();
    for (const [index, colour] of ['rgb(236, 238, 242)', 'rgb(236, 238, 242)', 'rgb(255, 141, 133)', 'rgb(235, 196, 106)'].entries()) {
      await expect(values[index]!).toHaveCSS('color', colour);
      await expect(values[index]!).toBeInViewport({ ratio: 1 });
    }
    const footer = page.getByRole('contentinfo');
    expect(await footer.evaluate((element) => [element.scrollHeight - element.clientHeight, element.scrollWidth - element.clientWidth])).toEqual([0, 0]);
    for (const value of values) expect(await value.evaluate((element) => element.getClientRects().length)).toBe(1);
  });
}

test('given /next is open, when the box records a new sample, then the rail shows its readings without a reload', async ({ dashboard, page }) => {
  dashboard.store.box.recordSample(boxSample({ sampledAt: new Date(Date.now() - 60_000).toISOString() }));
  await page.goto('/next');
  await expect(page.getByRole('status')).toHaveText('Live');
  await page.evaluate(() => {
    (globalThis as unknown as { unreloaded: boolean }).unreloaded = true;
  });

  dashboard.store.box.recordSample(boxSample({ cpu: 0.25 }));

  await expect(readingValues(page).first()).toHaveText('25%');
  expect(await page.evaluate(() => (globalThis as unknown as { unreloaded?: boolean }).unreloaded)).toBe(true);
});

const seedCounts = (store: Store) =>
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: new Date().toISOString(),
    closed: [],
    tickets: [{ number: 2, title: 'Queued', url: 'https://github.com/rameezk/forge/issues/2', parent: null, createdAt: '2026-09-28T10:00:00.000Z', forgeReady: true, blocked: false, forHuman: false, unreadableBlockers: 0, blockedBy: [], assignees: [] }],
    requests: [{ number: 4, title: 'Request', url: 'https://github.com/rameezk/forge/issues/4', createdAt: '2026-09-28T10:00:00.000Z' }],
  });

const countLinks = (page: Page) => ['1 needs you', '1 with forge', '0 failed'].map((name) => page.locator('[data-activity-strip]').getByRole('link', { name }));

for (const [width, height, rail] of [[1024, 800, 216], [1728, 1000, 216], [3840, 1500, 240]] as const) {
  test(`given /next at ${width} wide with a long page, when it is scrolled, then the activity strip stays pinned beside the rail`, async ({ dashboard, page }) => {
    seedCounts(dashboard.store);
    dashboard.setDeployStatus({ error: Array.from({ length: 200 }, (_, line) => `line ${line}`).join('\n') });
    await page.setViewportSize({ width, height });
    await page.goto('/next');
    const strip = page.locator('[data-activity-strip]');
    const pinned = await boxOf(strip);
    expect({ x: pinned.x, y: pinned.y, width: pinned.width }).toEqual({ x: rail, y: 0, width: width - rail });
    expect((await boxOf(page.locator('[data-attention-band]'))).y).toBeGreaterThanOrEqual(pinned.height);

    await page.mouse.move(width / 2, height / 2);
    await page.mouse.wheel(0, 100_000);

    await expect.poll(async () => (await boxOf(page.locator('[data-attention-band]'))).y).toBeLessThan(-1000);
    expect(await boxOf(strip)).toEqual(pinned);
    for (const link of countLinks(page)) await expect(link).toBeInViewport();
    for (const [index, colour] of ['rgb(255, 154, 92)', 'rgb(147, 166, 255)', 'rgb(255, 141, 133)'].entries()) {
      await expect(strip.locator('[data-icon]').nth(index).locator('..')).toHaveCSS('background-color', colour);
    }
    await expect(strip.getByText('with forge', { exact: true })).toBeVisible({ visible: width >= 1440 });
    expect(await sidewaysOverflow(page)).toBe(0);
  });
}

for (const width of [320, 393] as const) {
  test(`given /next on a phone ${width} wide, when it is opened, then the three counts sit beside the logo`, async ({ dashboard, page }) => {
    seedCounts(dashboard.store);
    await page.setViewportSize({ width, height: 852 });
    await page.goto('/next');

    const logo = await boxOf(page.getByRole('banner').getByRole('link', { name: 'Forge', exact: true }));
    for (const [index, icon] of ['person', 'anvil', 'cross'].entries()) {
      await expect(countLinks(page)[index]!.locator(`[data-icon="${icon}"]`)).toBeVisible();
    }
    const counts = await Promise.all(countLinks(page).map(boxOf));
    for (const count of counts) {
      expect(count.x).toBeGreaterThanOrEqual(logo.x + logo.width);
      expect(count.y + count.height / 2).toBeCloseTo(logo.y + logo.height / 2, 0);
      expect(count.x + count.width).toBeLessThanOrEqual(width);
    }
    expect(await sidewaysOverflow(page)).toBe(0);
  });
}

const seedSummary = (store: Store) => {
  const now = new Date().toISOString();
  const url = (number: number) => `https://github.com/rameezk/forge/issues/${number}`;
  const ticket = (number: number) => ({ number, title: `Ticket ${number}`, url: url(number), parent: null, createdAt: now });
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: now,
    requests: Array.from({ length: 120 }, (_, index) => ({ number: 1000 + index, title: `Request ${index}`, url: url(1000 + index), createdAt: now })),
    tickets: Array.from({ length: 150 }, (_, index) => ({ ...ticket(2000 + index), forgeReady: true, blocked: false, forHuman: false, unreadableBlockers: 0, blockedBy: [], assignees: [] })),
    closed: Array.from({ length: 130 }, (_, index) => ({ ...ticket(3000 + index), closedAt: now, forHuman: false })),
  });
};

for (const [width, height, inARow] of [[393, 852, false], [1024, 800, true], [1728, 1000, true]] as const) {
  test(`given the Overview with large figures, when it is opened ${width} wide, then the three panels ${inARow ? 'sit in a row' : 'stack'} and the page does not scroll sideways`, async ({ dashboard, page }) => {
    seedSummary(dashboard.store);
    await page.setViewportSize({ width, height });
    await page.goto('/next');
    await fontsReady(page);

    const panels = await Promise.all(['person', 'forge', 'landed'].map((panel) => boxOf(page.locator(`[data-panel="${panel}"]`))));
    const [person, forge, landed] = panels as [(typeof panels)[number], (typeof panels)[number], (typeof panels)[number]];
    if (inARow) {
      expect([forge.y, landed.y]).toEqual([person.y, person.y]);
      expect(forge.x).toBeGreaterThanOrEqual(person.x + person.width);
      expect(landed.x).toBeGreaterThanOrEqual(forge.x + forge.width);
    } else {
      expect([forge.x, landed.x]).toEqual([person.x, person.x]);
      expect(forge.y).toBeGreaterThanOrEqual(person.y + person.height);
      expect(landed.y).toBeGreaterThanOrEqual(forge.y + forge.height);
    }
    expect(await sidewaysOverflow(page)).toBe(0);
    for (const panel of ['person', 'forge', 'landed']) {
      expect(await page.locator(`[data-panel="${panel}"]`).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    }
  });
}
