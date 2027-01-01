import type { RunRecord } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const run: RunRecord = {
  id: 'run-01',
  worker: 'builder',
  harness: 'pi',
  model: 'z-ai/glm-5',
  reasoningEffort: 'high',
  startTime: '2026-09-21T10:00:00.000Z',
  endTime: '2026-09-21T12:00:00.000Z',
  status: 'exceeded',
  costStatus: 'billed',
  costUsd: 0.73,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 186,
  outputTokens: 31_840,
  cacheReadTokens: 800,
  cacheWriteTokens: 200,
  transcriptRef: null,
  sessionId: null,
  error: 'The harness was stopped at its timeout.\n\nRan `npm test` three times.',
  ticket: { repository: 'forge', number: 1161, url: 'https://github.com/rameezk/forge/issues/1161' },
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: 7200,
  maxCostUsd: 5,
  exceededLimit: 'timeout',
  unrecognizedModel: null,
  counters: { toolCalls: 22, failedToolResults: 1, retries: 0, compactions: 0 },
};

test("given a finished run's page under /next, when forge records something about it, then the page shows it without a reload", async ({ dashboard, page }) => {
  dashboard.store.runs.insertRun(run);
  await page.goto('/next/runs/run-01');
  await expect(page.getByRole('status')).toHaveText('Live');
  await page.evaluate(() => {
    (globalThis as unknown as { unreloaded: boolean }).unreloaded = true;
  });
  await expect(page.locator('[data-tile="peak-memory"]')).toContainText('not recorded');

  dashboard.store.runs.recordFigures('run-01', { memoryBytes: 1.5 * 1024 ** 3, cpuTimeUsec: 100_000_000, killedCommands: 0 });

  await expect(page.locator('[data-tile="peak-memory"]')).toContainText('1.5 GiB');
  expect(await page.evaluate(() => (globalThis as unknown as { unreloaded?: boolean }).unreloaded)).toBe(true);
});

test('given a run page, when the operator follows the switch and back, then the same run opens in each UI', async ({ dashboard, page }) => {
  dashboard.store.runs.insertRun(run);
  await page.goto('/runs/run-01');

  await page.getByRole('link', { name: 'Try the new UI' }).click();
  await expect(page).toHaveURL('/next/runs/run-01');
  await expect(page.locator('[data-outcome-card]')).toBeVisible();

  await page.getByRole('link', { name: 'Back to the current UI' }).click();
  await expect(page).toHaveURL('/runs/run-01');
});

test('given a phone, when a run with meters is opened under /next, then the meters fill by their share and nothing scrolls sideways', async ({ dashboard, page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  dashboard.store.runs.insertRun(run);

  await page.goto('/next/runs/run-01');

  const filled = (name: string) =>
    page.locator(`[data-meter="${name}"]`).evaluate((meter) => (meter.firstElementChild as unknown as { offsetWidth: number }).offsetWidth / (meter as unknown as { offsetWidth: number }).offsetWidth);
  expect(await filled('cost')).toBeCloseTo(0.146, 1);
  expect(await filled('duration')).toBeCloseTo(1, 1);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});
