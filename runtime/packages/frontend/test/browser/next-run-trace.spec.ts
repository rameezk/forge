import type { Page } from '@playwright/test';
import type { HarnessEvent, RunRecord, Store } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const run: RunRecord = {
  id: 'run-01',
  worker: 'builder',
  harness: 'pi',
  model: 'z-ai/glm-5',
  reasoningEffort: 'high',
  startTime: '2026-09-21T10:00:00.000Z',
  endTime: '2026-09-21T10:01:40.000Z',
  status: 'success',
  costStatus: 'billed',
  costUsd: 0.04,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 10,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  transcriptRef: 'run-01.jsonl',
  sessionId: null,
  error: null,
  ticket: null,
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: null,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: null,
};

const usage = { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

const at = (seconds: number): string => new Date(Date.parse(run.startTime) + seconds * 1000).toISOString();

const said = (generationId: string, text: string, seconds: number, subagent?: string): HarnessEvent => ({
  type: 'message', role: 'assistant', text, usage, generationId, at: at(seconds), ...(subagent === undefined ? {} : { subagent }),
});

const LONG = `npm test -- ${'--test-name-pattern queue '.repeat(20)}`;

const seed = (dashboard: { store: Store; appendEvents: (ref: string, ...events: HarnessEvent[]) => void }): void => {
  dashboard.store.runs.insertRun(run);
  dashboard.appendEvents(
    'run-01.jsonl',
    said('gen-1', 'looking at it', 10),
    { type: 'tool_call', id: 't1', name: 'bash', arguments: { command: LONG }, at: at(10) },
    { type: 'tool_result', id: 't1', isError: false, text: 'total 0', at: at(40) },
    said('gen-2', 'delegating', 50),
    { type: 'tool_call', id: 'task-1', name: 'subagent', arguments: { task: 'review the diff '.repeat(20) }, at: at(50) },
    said('gen-3', 'reviewed', 60, 'task-1'),
    { type: 'tool_result', id: 'task-1', isError: false, text: 'looks fine', at: at(61) },
  );
  ['gen-1', 'gen-2', 'gen-3'].forEach((generationId, index) => {
    dashboard.store.runs.recordGeneration({
      runId: 'run-01',
      generationId,
      subagent: index === 2 ? 'task-1' : null,
      kind: 'message',
      usage,
      estimatedCostUsd: [0.01, 0.02, 0.005][index]!,
      listPriceEquivalentUsd: null,
      createdAt: at(index + 1),
    });
  });
};

const openTrace = async (page: Page): Promise<void> => {
  await page.goto('/next/runs/run-01');
  await page.locator('[data-trace-summary]').click();
};

const step = (page: Page, key: string) => page.locator(`[data-step][data-step-key="${key}"]`);

const sideways = (page: Page) => page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth);

test('given the trace under /next, when a step is chosen, then its details show and stay through a live update', async ({ dashboard, page }) => {
  seed(dashboard);
  await openTrace(page);
  await expect(page.getByRole('status')).toHaveText('Live');

  await step(page, '0-0').click();

  const detail = page.locator('[data-step-detail]:visible');
  await expect(detail).toContainText('total 0');
  await expect(step(page, '0-0')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(detail).toContainText('delegating');

  dashboard.store.runs.recordFigures('run-01', { memoryBytes: 1.5 * 1024 ** 3, cpuTimeUsec: 100_000_000, killedCommands: 0 });
  await expect(page.locator('[data-tile="peak-memory"]')).toContainText('1.5 GiB');
  await expect(detail).toContainText('delegating');
  await expect(step(page, '1')).toBeVisible();
});

test('given the trace under /next, when it is switched from Time to Cost, then each bar shows its share of the cost', async ({ dashboard, page }) => {
  seed(dashboard);
  await openTrace(page);
  const time = step(page, '0').locator('[data-step-timeline]');
  const cost = step(page, '0').locator('[data-step-track]');
  await expect(time).toBeVisible();
  await expect(cost).toBeHidden();

  await page.getByRole('button', { name: 'Cost' }).click();

  await expect(page.getByRole('button', { name: 'Cost' })).toHaveAttribute('aria-pressed', 'true');
  await expect(time).toBeHidden();
  const share = (key: string) =>
    step(page, key).locator('[data-step-bar]').evaluate((bar) => (bar as unknown as { offsetWidth: number }).offsetWidth / (bar.parentElement as unknown as { offsetWidth: number }).offsetWidth);
  expect(await share('0')).toBeCloseTo(0.5, 1);
  expect(await share('1')).toBeCloseTo(1, 1);
});

test('given a phone, when the trace is opened under /next, then its steps are there and nothing scrolls sideways', async ({ dashboard, page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  seed(dashboard);
  await openTrace(page);

  await step(page, '0-0').click();

  await expect(page.locator('[data-step-detail]:visible')).toContainText('total 0');
  await expect(step(page, '1-0-0')).toBeVisible();
  const [activity, trace, details] = await Promise.all(['[data-activity]', '[data-trace-section]', '[data-run-details]'].map(async (selector) => (await page.locator(selector).boundingBox())!));
  expect(activity!.y + activity!.height).toBeLessThan(trace!.y);
  expect(trace!.y + trace!.height).toBeLessThan(details!.y);
  expect(await sideways(page)).toBe(0);
});

test('given a laptop and an ultrawide screen, when a run is opened under /next, then the trace sits left of the activity, and between the figures and the activity', async ({ dashboard, page }) => {
  seed(dashboard);
  const box = async (selector: string) => (await page.locator(selector).boundingBox())!;

  await page.setViewportSize({ width: 1728, height: 1000 });
  await openTrace(page);
  const laptop = [await box('[data-trace-section]'), await box('[data-activity]')] as const;
  expect(laptop[0].x + laptop[0].width).toBeLessThan(laptop[1].x);
  expect(laptop[0].y + laptop[0].height).toBeLessThan((await box('[data-run-details]')).y);
  expect(await sideways(page)).toBe(0);

  await page.setViewportSize({ width: 3840, height: 1500 });
  const [tiles, trace, activity] = [await box('[data-tiles]'), await box('[data-trace-section]'), await box('[data-activity]')];
  expect(tiles.x + tiles.width).toBeLessThan(trace.x);
  expect(trace.x + trace.width).toBeLessThan(activity.x);
  const details = await box('[data-run-details]');
  expect(details.y).toBeGreaterThan(tiles.y + tiles.height);
  expect(details.x + details.width).toBeLessThan(trace.x);
  expect(await sideways(page)).toBe(0);
});
