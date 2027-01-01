import { expect, test } from './dashboard.ts';

test.use({ viewport: { width: 1728, height: 1000 }, colorScheme: 'light' });

test('given the current Board and a light appearance, when the operator follows the switch and back, then /next is dark in between', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try the new UI' }).click();

  await expect(page).toHaveURL('/next');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(15, 17, 21)');
  await expect(page.locator('[data-rail]')).toHaveCSS('background-color', 'rgb(23, 26, 32)');

  await page.getByRole('link', { name: 'Back to the current UI' }).click();
  await expect(page).toHaveURL('/');
});

for (const [width, height, rail] of [[1728, 1000, 216], [3840, 1500, 240]] as const) {
  test(`given /next at ${width} wide with a long page, when it is scrolled, then the rail stays in view and the band scrolls with the page`, async ({ dashboard, page }) => {
    dashboard.setDeployStatus({ error: Array.from({ length: 200 }, (_, line) => `line ${line}`).join('\n') });
    await page.setViewportSize({ width, height });
    await page.goto('/next');
    const aside = page.locator('[data-rail]');
    expect(await aside.boundingBox()).toEqual({ x: 0, y: 0, width: rail, height });

    await page.mouse.move(width / 2, height / 2);
    await page.mouse.wheel(0, 100_000);

    await expect.poll(async () => (await page.locator('[data-attention-band]').boundingBox())!.y).toBeLessThan(-1000);
    expect(await aside.boundingBox()).toEqual({ x: 0, y: 0, width: rail, height });
    await expect(page.getByRole('link', { name: 'Back to the current UI' })).toBeInViewport();
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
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
  await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  for (const selector of ['h1', '[data-menu-bar] a', '[data-rail-foot] [data-forge-commit], [data-rail-foot] code']) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    expect(fonts.map(({ familyName, isCustomFont }) => [familyName, isCustomFont]), selector).toEqual([['JetBrains Mono', true]]);
  }
  expect(elsewhere).toEqual([]);
});

test('given a deploy error naming a flag, when /next is opened, then its two hyphens are drawn as two separate hyphens', async ({ dashboard, page }) => {
  dashboard.setDeployStatus({ error: 'git push --force was refused' });
  await page.goto('/next');
  await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready);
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
