import { fingerprintHash } from '@forge/shared';
import type { ConfigFingerprint, RunRecord, Store } from '@forge/shared';
import { GLM, SONNET, seedStore, type Seed } from '../insights-seed.ts';
import type { Page } from '@playwright/test';
import { expect, test } from './dashboard.ts';

const fingerprint: ConfigFingerprint = {
  model: 'anthropic/claude-sonnet-5.5',
  reasoningEffort: 'high',
  harnessArgs: [],
  harnessVersion: '1.0.0',
  promptTemplate: '3fa2c9d1',
  systemPrompt: 's',
  tools: 't',
  skills: 'k',
};

const workload = (id: string, overrides: Partial<RunRecord> = {}): RunRecord => ({
  id,
  worker: 'builder',
  harness: 'pi',
  model: fingerprint.model,
  reasoningEffort: 'high',
  startTime: '2026-09-21T10:00:00.000Z',
  endTime: '2026-09-21T10:03:00.000Z',
  status: 'success',
  costStatus: 'billed',
  costUsd: 0.1,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 100,
  outputTokens: 10,
  cacheReadTokens: 300,
  cacheWriteTokens: 0,
  transcriptRef: null,
  sessionId: null,
  error: null,
  ticket: null,
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: null,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: { toolCalls: 4, failedToolResults: 0, retries: 0, compactions: 0 },
  ...overrides,
});

const record = (store: Store, run: RunRecord): void => {
  store.runs.insertRun(run);
  store.runs.recordFingerprint(run.id, { fingerprint, hash: fingerprintHash(fingerprint), forgeGitSha: null, baseCommit: null });
};

test('given the insights page open on a cohort, when one of its workloads ends, then the cohort row updates without a reload', async ({
  dashboard,
  page,
}) => {
  record(dashboard.store, workload('done'));
  record(dashboard.store, workload('running', { status: 'running', endTime: null, costStatus: 'pending', costUsd: 0 }));
  await page.goto('/insights?manual=1');
  const row = page.locator('[data-cohort]');
  await expect(row.locator('[data-metric="workloads"]')).toHaveText('1');
  await expect(page.locator('#live')).toHaveText('Live');

  dashboard.store.runs.finalizeRun('running', { status: 'success', sessionId: null, error: null, endTime: '2026-09-21T10:05:00.000Z' });

  await expect(row.locator('[data-metric="workloads"]')).toHaveText('2');
});

test('given the insights page, when it is opened at phone width, then the navigation links to it and the page does not scroll sideways', async ({
  dashboard,
  page,
}) => {
  record(dashboard.store, workload('done'));
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/workloads?range=any');

  await page.getByRole('link', { name: 'Insights' }).click();

  await expect(page).toHaveURL(/\/insights$/);
  await expect(page.getByRole('heading', { name: 'Insights' })).toBeVisible();
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('given the insights page open on the chart, when a workload ends, then its point appears without a reload', async ({ dashboard, page }) => {
  record(dashboard.store, workload('done'));
  record(dashboard.store, workload('running', { status: 'running', endTime: null, costStatus: 'pending', costUsd: 0 }));
  await page.goto('/insights?manual=1&tab=cost&range=any');
  await expect(page.locator('[data-point]')).toHaveCount(1);
  await expect(page.locator('#live')).toHaveText('Live');

  dashboard.store.runs.finalizeRun('running', { status: 'success', sessionId: null, error: null, endTime: '2026-09-21T10:05:00.000Z' });

  await expect(page.locator('[data-point]')).toHaveCount(2);
});

test('given workloads on the insights page, when it is opened at phone width, then the chart fits inside the viewport', async ({ dashboard, page }) => {
  record(dashboard.store, workload('one'));
  record(dashboard.store, workload('two', { startTime: '2026-09-23T10:00:00.000Z', endTime: '2026-09-23T10:02:00.000Z', costUsd: 2 }));
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/insights?manual=1&tab=cost&range=any');
  await expect(page.locator('[data-chart="cost"]')).toBeVisible();

  const box = await page.locator('[data-chart="cost"]').boundingBox();

  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`given an active and a previous cohort in ${colorScheme} mode, when the insights page loads, then the chart, legend and provider shares draw the previous cohort in a receding grey and the active one in a series colour`, async ({ dashboard, page }) => {
    const previous: ConfigFingerprint = { ...fingerprint, model: 'z-ai/glm-5', reasoningEffort: null, promptTemplate: '9b1e77aa' };
    const hashOf = (config: ConfigFingerprint): string => fingerprintHash(config);
    const dispatched = (id: string, startTime: string, endTime: string, config: ConfigFingerprint): void => {
      const run = workload(id, { startTime, endTime, ticket: { repository: 'forge', number: Number(id.slice(-1)), url: 'https://github.com/rameezk/forge/issues/1' } });
      dashboard.store.runs.insertRun(run);
      dashboard.store.runs.recordFingerprint(id, { fingerprint: config, hash: hashOf(config), forgeGitSha: null, baseCommit: null });
      const started = dashboard.store.workloads.startDispatch(run.ticket!, id, startTime, 100, null);
      if (!('started' in started)) throw new Error('dispatch did not start');
      dashboard.store.workloads.endDispatch(started.started, { state: 'failed', reason: 'no-pull-request', detail: null }, endTime);
    };
    dispatched('old1', '2026-09-20T10:00:00.000Z', '2026-09-20T10:03:00.000Z', previous);
    dispatched('new2', '2026-09-21T10:00:00.000Z', '2026-09-21T10:03:00.000Z', fingerprint);
    await page.emulateMedia({ colorScheme });

    await page.goto('/insights?tab=cost&range=any');

    const styleOf = (selector: string, property: 'stroke' | 'backgroundColor'): Promise<string> =>
      page.locator(selector).evaluate((element, name) => element.ownerDocument.defaultView!.getComputedStyle(element)[name], property);
    const activePoint = '[data-point][data-run="new2"]';
    const previousPoint = '[data-point][data-run="old1"]';
    await expect(page.locator(`${activePoint} [data-shape]`)).toBeVisible();
    await expect(page.locator(`${previousPoint} [data-shape]`)).toBeVisible();
    expect(await styleOf(previousPoint, 'stroke')).not.toBe(await styleOf(activePoint, 'stroke'));
    await expect(page.locator(activePoint)).toHaveCSS('opacity', '1');
    await expect(page.locator(previousPoint)).toHaveCSS('opacity', '0.6');
    const swatch = (hash: string): string => `[data-legend-cohort="${hash}"] span:first-child`;
    expect(await styleOf(swatch(hashOf(previous)), 'backgroundColor')).not.toBe(await styleOf(swatch(hashOf(fingerprint)), 'backgroundColor'));
    await page.screenshot({ path: `test-results/insights-charts-${colorScheme}.png`, fullPage: true });
  });
}

const THIRD: ConfigFingerprint = { ...SONNET, promptTemplate: 'c3c3c3c3' };
const quick = { seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 };

const COHORTS: Seed[] = [
  { id: 'old', fingerprint: GLM, worker: 'refiner', start: '2026-09-01T10:00:00.000Z', ...quick },
  { id: 'unknown', start: '2026-09-02T10:00:00.000Z', ...quick },
  { id: 'later', fingerprint: THIRD, worker: 'refiner', start: '2026-09-05T10:00:00.000Z', ...quick },
  { id: 'now', fingerprint: SONNET, start: '2026-09-21T10:00:00.000Z', ...quick },
];

const previousToggle = (page: Page) => page.getByRole('button', { name: /Previous cohorts/ });

test('given active and previous cohorts, when the insights page loads, then previous cohorts are collapsed under a header with their count and last run', async ({ dashboard, page }) => {
  seedStore(dashboard.store, COHORTS);

  await page.goto('/insights');

  await expect(page.locator('[data-cohort-group="active"] [data-cohort]')).toHaveCount(2);
  await expect(page.locator('[data-cohort-group="previous"] [data-cohort]').first()).toBeHidden();
  await expect(previousToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(previousToggle(page)).toContainText('2');
  await expect(previousToggle(page)).toContainText('last run 2026-09-02 10:00');
});

test('given collapsed previous cohorts, when the header is activated, then they show in the same table aligned with the active rows, and a fresh load shows them collapsed again', async ({ dashboard, page }) => {
  seedStore(dashboard.store, COHORTS);
  await page.goto('/insights');

  await previousToggle(page).click();

  const previous = page.locator('[data-cohort-group="previous"] [data-cohort]');
  await expect(previous).toHaveCount(2);
  await expect(previous.first()).toBeVisible();
  await expect(previous.locator('[data-owner]')).toHaveText(['Ran for refiner on forge', 'Ran for builder on forge']);
  await expect(previousToggle(page)).toHaveAttribute('aria-expanded', 'true');
  const columns = (selector: string) =>
    page.locator(selector).first().locator('td').evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().right)));
  expect(await columns('[data-cohort-group="previous"] [data-cohort]')).toEqual(await columns('[data-cohort-group="active"] [data-cohort]'));

  await page.reload();

  await expect(previous.first()).toBeHidden();
});

test('given expanded previous cohorts, when a workload ends and the page updates live, then they stay expanded', async ({ dashboard, page }) => {
  seedStore(dashboard.store, [...COHORTS, { id: 'running', fingerprint: GLM, worker: 'refiner', dispatched: false, running: true, start: '2026-09-03T10:00:00.000Z', ...quick }]);
  await page.goto('/insights?manual=1');
  await expect(page.locator('#live')).toHaveText('Live');
  await previousToggle(page).click();

  dashboard.store.runs.finalizeRun('running', { status: 'success', sessionId: null, error: null, endTime: '2026-09-03T10:05:00.000Z' });

  await expect(page.locator(`tr[data-cohort="${fingerprintHash(GLM)}"] [data-metric="workloads"]`)).toHaveText('2');
  await expect(page.locator(`tr[data-cohort="${fingerprintHash(GLM)}"]`)).toBeVisible();
});

test('given expanded previous cohorts, when the page is opened at phone width, then the group headers and owner lines sit inside the table and the page does not scroll sideways', async ({ dashboard, page }) => {
  seedStore(dashboard.store, COHORTS);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/insights');

  await previousToggle(page).click();

  await expect(page.locator('[data-cohort-group="previous"] [data-owner]').first()).toBeVisible();
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('given the Cost tab open, when the page reloads or its link is opened in a fresh browser, then the Cost tab is open', async ({ dashboard, page, browser }) => {
  seedStore(dashboard.store, COHORTS);
  await page.goto('/insights?range=any');
  await expect(page.getByRole('link', { name: 'Delivery' })).toHaveAttribute('aria-current', 'page');

  await page.getByRole('link', { name: 'Cost' }).click();

  await expect(page).toHaveURL(/tab=cost/);
  await expect(page.getByRole('link', { name: 'Cost' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-cost-chart]')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('link', { name: 'Cost' })).toHaveAttribute('aria-current', 'page');
  const fresh = await browser.newPage();
  await fresh.goto(page.url());
  await expect(fresh.getByRole('link', { name: 'Cost' })).toHaveAttribute('aria-current', 'page');
  await expect(fresh.locator('[data-cost-chart]')).toBeVisible();
  await fresh.close();
});

test('given a filter chosen on Delivery, when the Cost tab is opened and the filters are applied there, then the filter and the tab both stay', async ({ dashboard, page }) => {
  seedStore(dashboard.store, COHORTS);
  await page.goto('/insights?worker=builder');

  await page.getByRole('link', { name: 'Cost' }).click();
  await page.getByLabel('Kind').selectOption('all');
  await page.getByRole('button', { name: 'Apply' }).click();

  await expect(page).toHaveURL(/tab=cost/);
  await expect(page).toHaveURL(/worker=builder/);
  await expect(page).toHaveURL(/kind=all/);
  await expect(page.getByRole('link', { name: 'Cost' })).toHaveAttribute('aria-current', 'page');
});

for (const tab of ['', '&tab=cost', '&tab=failures']) {
  test(`given a table wider than the viewport on ${tab === '' ? 'Delivery' : tab === '&tab=cost' ? 'Cost' : 'Failures'}, when it is scrolled sideways, then the Cohort column stays pinned to the left edge`, async ({ dashboard, page }) => {
    seedStore(dashboard.store, COHORTS);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`/insights?kind=dispatch&range=any${tab}`);
    const region = page.locator('[data-cohorts]');
    const cell = page.locator('[data-cohort-group="active"] [data-cohort]').first().locator('[data-metric="label"]');
    const heading = page.getByRole('columnheader', { name: 'Cohort', exact: true });
    await expect(cell).toBeVisible();
    const before = await region.evaluate((element) => element.getBoundingClientRect().left);

    await region.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));

    expect(await region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    expect(Math.abs((await cell.boundingBox())!.x - before)).toBeLessThan(2);
    expect(Math.abs((await heading.boundingBox())!.x - before)).toBeLessThan(2);
  });
}

test('given the Delivery tab at phone width, when a range is clicked, another tab is opened and dates are applied, then the range carries across and the typed dates win', async ({
  dashboard,
  page,
}) => {
  const now = new Date().toISOString();
  record(dashboard.store, workload('today', { startTime: now, endTime: now }));
  record(dashboard.store, workload('old'));
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/insights?manual=1');
  const button = (name: string) => page.getByRole('navigation', { name: 'Range' }).getByRole('link', { name });
  const counted = page.locator('[data-cohort] [data-metric="workloads"]');
  await expect(counted).toHaveText('2');
  await expect(button('Any time')).toHaveAttribute('aria-current', 'true');

  await button('Last 30 days').click();

  await expect(page).toHaveURL(/range=30d/);
  await expect(button('Last 30 days')).toHaveAttribute('aria-current', 'true');
  await expect(counted).toHaveText('1');
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

  await page.getByRole('navigation', { name: 'Insights views' }).getByRole('link', { name: 'Cost' }).click();

  await expect(button('Last 30 days')).toHaveAttribute('aria-current', 'true');
  await expect(counted).toHaveText('1');

  await page.getByLabel('From').fill('2026-09-21');
  await page.getByLabel('To', { exact: true }).fill('2026-09-21');
  await page.getByRole('button', { name: 'Apply' }).click();

  await expect(page).toHaveURL(/from=2026-09-21/);
  await expect(counted).toHaveText('1');
  await expect(page.locator('[data-range-preset][aria-current]')).toHaveCount(0);
});

for (const tab of ['delivery', 'risk']) {
  test(`given the ${tab} tab on a wide screen, when the filter form is shown, then its selects, date fields and Apply button share one top and height`, async ({ dashboard, page }) => {
    record(dashboard.store, workload('one'));
    await page.goto(`/insights?tab=${tab}`);

    const boxes = await page.locator('[data-filters] select, [data-filters] input[type="date"], [data-filters] button').evaluateAll((elements) =>
      elements.map((element) => {
        const { top, height } = element.getBoundingClientRect();
        return `${Math.round(top)}+${Math.round(height)}`;
      }),
    );

    expect(new Set(boxes).size, boxes.join(' ')).toBe(1);
  });
}

const SERVED: Seed[] = [
  { id: 'old1', fingerprint: GLM, start: '2026-09-01T10:00:00.000Z', providers: { Anthropic: 100 }, ...quick },
  { id: 'old2', fingerprint: THIRD, start: '2026-09-05T10:00:00.000Z', providers: { Anthropic: 100 }, ...quick },
  { id: 'now', fingerprint: SONNET, start: '2026-09-21T10:00:00.000Z', providers: { Anthropic: 100 }, ...quick },
];

test('given expanded previous cohorts in Provider share, when a workload ends and the page updates live, then they show their bars and stay expanded', async ({ dashboard, page }) => {
  seedStore(dashboard.store, [...SERVED, { id: 'running', fingerprint: GLM, dispatched: false, running: true, start: '2026-09-03T10:00:00.000Z', ...quick }]);
  await page.goto('/insights?tab=cost&manual=1&range=any');
  await expect(page.locator('#live')).toHaveText('Live');
  const section = page.locator('[data-provider-shares]');
  const bars = section.locator('[data-cohort-group="previous-providers"] [data-provider-bar]');
  await expect(bars.first()).toBeHidden();

  await section.getByRole('button', { name: /Previous cohorts/ }).click();
  await expect(bars).toHaveCount(2);
  await expect(bars.first()).toBeVisible();
  await expect(bars.last()).toBeVisible();

  const workloads = page.locator(`tr[data-cohort="${fingerprintHash(GLM)}"] [data-metric="workloads"]`);
  await expect(workloads).toHaveText('1');
  dashboard.store.runs.finalizeRun('running', { status: 'success', sessionId: null, error: null, endTime: '2026-09-03T10:05:00.000Z' });

  await expect(workloads).toHaveText('2');
  await expect(bars.first()).toBeVisible();
  await expect(section.getByRole('button', { name: /Previous cohorts/ })).toHaveAttribute('aria-expanded', 'true');
});

test('given the spend chart with a tall column beside a near-zero one, when the operator tabs to the near-zero column and presses Enter, then it takes focus visibly, is named by its date and total, and opens its workloads', async ({ dashboard, page }) => {
  seedStore(dashboard.store, [
    { id: 'tiny', fingerprint: SONNET, start: '2026-09-21T10:00:00.000Z', ...quick, cost: 0.01 },
    { id: 'tall', fingerprint: SONNET, start: '2026-09-22T10:00:00.000Z', ...quick, cost: 50 },
  ]);
  await page.goto('/insights?tab=cost&from=2026-09-21&to=2026-09-22');
  const column = page.locator('[data-spend-panel="billed"] a').first();

  for (let presses = 0; presses < 60 && !(await column.evaluate((element) => element.matches(':focus'))); presses += 1) await page.keyboard.press('Tab');

  await expect(column).toBeFocused();
  await expect(column).toHaveAccessibleName('Sep 21: $0.01 billed');
  await expect(column).toHaveCSS('outline-style', 'solid');
  await expect(column).toHaveCSS('outline-width', '2px');
  expect((await column.boundingBox())!.height).toBeGreaterThan(100);
  await page.screenshot({ path: 'test-results/spend-column-focus.png' });

  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/workloads\?from=2026-09-21&to=2026-09-21$/);
  await expect(page.locator('tr[data-run]')).toHaveCount(1);
});
