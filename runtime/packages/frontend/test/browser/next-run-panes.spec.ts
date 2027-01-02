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
  endTime: null,
  status: 'running',
  costStatus: 'pending',
  costUsd: 0,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  transcriptRef: 'run-01.jsonl',
  sessionId: null,
  error: null,
  ticket: null,
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: 7200,
  maxCostUsd: 5,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: null,
};

const usage = { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

const LONG = 'The phone check fails only because the rows carry no data attribute yet. '.repeat(20);

const said = (generationId: string, text: string): HarnessEvent => ({
  type: 'message', role: 'assistant', text, usage, generationId, at: '2026-09-21T10:00:05.000Z',
});

type Dashboard = { store: Store; appendEvents: (ref: string, ...events: HarnessEvent[]) => void };

const record = (dashboard: Dashboard, generationId: string, text: string): void => {
  dashboard.appendEvents('run-01.jsonl', said(generationId, text));
  dashboard.store.runs.recordGeneration({
    runId: 'run-01',
    generationId,
    subagent: null,
    kind: 'message',
    usage,
    estimatedCostUsd: 0.01,
    listPriceEquivalentUsd: null,
    createdAt: '2026-09-21T10:00:05.000Z',
  });
};

const seed = (dashboard: Dashboard): void => {
  dashboard.store.runs.insertRun(run);
  for (let index = 1; index <= 60; index += 1) record(dashboard, `gen-${index}`, `step ${index}`);
  record(dashboard, 'gen-long', LONG);
  for (let index = 0; index < 80; index += 1) {
    dashboard.store.runs.recordSkillLoad({ runId: 'run-01', skill: `skill-${index}`, source: 'prompt', subagent: null, coverage: null, loadedAt: run.startTime });
  }
};

const raiseAttention = (store: Store): void => {
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: new Date().toISOString(), requests: [], tickets: [], closed: [] });
  store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['its default branch does not require an approving review'] });
};

const PANES = ['[data-run-figures]', '[data-trace-section]', '[data-activity-rows]'];

const overflow = (page: Page) =>
  page.locator('html').evaluate((element) => ({ down: element.scrollHeight - element.clientHeight, sideways: element.scrollWidth - element.clientWidth }));

const scrollTops = (page: Page): Promise<number[]> => Promise.all(PANES.map((pane) => page.locator(pane).evaluate((element) => element.scrollTop)));

const wheel = async (page: Page, index: number, distance: number): Promise<void> => {
  await page.locator(PANES[index]!).hover();
  await page.mouse.wheel(0, distance);
  await expect.poll(async () => (await scrollTops(page))[index]).toBe(distance);
};

for (const [width, height] of [[2400, 1200], [3840, 1500]] as const) {
  test(`given a long trace and a long transcript, when the run page is opened under /next ${width} wide, then the page does not scroll and its three panes each scroll by themselves`, async ({ dashboard, page }) => {
    seed(dashboard);
    await page.setViewportSize({ width, height });

    await page.goto('/next/runs/run-01');

    expect(await overflow(page)).toEqual({ down: 0, sideways: 0 });
    await expect(page.locator('[data-step]').first()).toBeVisible();
    const boxes = await Promise.all(PANES.map(async (pane) => (await page.locator(pane).boundingBox())!));
    expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(boxes[1]!.x);
    expect(boxes[1]!.x + boxes[1]!.width).toBeLessThanOrEqual(boxes[2]!.x);
    for (const box of boxes) expect(box.y + box.height).toBeLessThanOrEqual(height);
    await wheel(page, 0, 120);
    expect(await scrollTops(page)).toEqual([120, 0, 0]);
    await wheel(page, 1, 160);
    expect(await scrollTops(page)).toEqual([120, 160, 0]);
    await wheel(page, 2, 200);
    expect(await scrollTops(page)).toEqual([120, 160, 200]);
    expect(await page.locator('html').evaluate((element) => element.scrollTop)).toBe(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/after-${width}.png` });
  });
}

test("given a running workload's panes scrolled down on an ultrawide screen, when a live update arrives, then each pane is where the operator left it", async ({ dashboard, page }) => {
  seed(dashboard);
  await page.setViewportSize({ width: 3840, height: 1500 });
  await page.goto('/next/runs/run-01');
  await expect(page.getByRole('status')).toHaveText('Live');
  await wheel(page, 0, 120);
  await wheel(page, 1, 160);

  record(dashboard, 'gen-late', 'Committing the change now.');
  raiseAttention(dashboard.store);
  dashboard.store.runs.recordFigures('run-01', { memoryBytes: 1.5 * 1024 ** 3, cpuTimeUsec: 100_000_000, killedCommands: 0 });

  await expect(page.locator('[data-activity-row]').first()).toContainText('Committing the change now.');
  await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
  await expect(page.locator('[data-tile="peak-memory"]')).toContainText('1.5 GiB');
  expect(await scrollTops(page)).toEqual([120, 160, 0]);
});

for (const [width, height] of [[1728, 1000], [3840, 1500]] as const) {
  test(`given a running workload with long narration under an attention band, when its run page is opened under /next ${width} wide, then the page fits the screen`, async ({ dashboard, page }) => {
    seed(dashboard);
    raiseAttention(dashboard.store);
    await page.setViewportSize({ width, height });

    await page.goto('/next/runs/run-01');

    await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
    expect(await overflow(page)).toEqual({ down: 0, sideways: 0 });
    const activity = (await page.locator('[data-activity]').boundingBox())!;
    expect(activity.y + activity.height).toBeLessThanOrEqual(height);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/band-${width}.png` });
  });
}

for (const [width, height] of [[2400, 1200], [3840, 1500]] as const) {
  test(`given a long trace ${width} wide, when a step is chosen, then its details show on screen`, async ({ dashboard, page }) => {
    seed(dashboard);
    await page.setViewportSize({ width, height });
    await page.goto('/next/runs/run-01');

    await page.locator('[data-step]').nth(2).click();

    await expect(page.locator('[data-step-detail]:visible')).toBeInViewport();
    expect(await overflow(page)).toEqual({ down: 0, sideways: 0 });
  });
}

test('given the trace 2400 wide, when steps low in the pane are chosen by pointer and by keyboard, then the chosen step stays above its details', async ({ dashboard, page }) => {
  seed(dashboard);
  await page.setViewportSize({ width: 2400, height: 1200 });
  await page.goto('/next/runs/run-01');
  const clear = async (): Promise<boolean> => {
    const row = (await page.locator('[data-step][aria-selected="true"]').boundingBox())!;
    const details = (await page.locator('[data-trace-detail]').boundingBox())!;
    return row.y + row.height <= details.y + 1;
  };

  const box = (await page.locator('[data-trace-section]').boundingBox())!;
  await page.mouse.click(box.x + 200, box.y + box.height - 120);
  await expect(page.locator('[data-step-detail]:visible')).toBeVisible();
  expect(await clear()).toBe(true);

  for (let index = 0; index < 12; index += 1) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  expect(await clear()).toBe(true);
});

test('given the run page on an ultrawide screen, when it is read or tabbed through, then the trace is open and its heading is no toggle', async ({ dashboard, page }) => {
  seed(dashboard);
  await page.setViewportSize({ width: 3840, height: 1500 });
  await page.goto('/next/runs/run-01');
  await expect(page.getByRole('status')).toHaveText('Live');
  const trace = page.locator('[data-trace-section]');
  await expect(trace).toHaveAttribute('open');
  await expect(page.locator('[data-trace-summary]')).toHaveAttribute('tabindex', '-1');

  record(dashboard, 'gen-late', 'Committing the change now.');

  await expect(page.locator('[data-activity-row]').first()).toContainText('Committing the change now.');
  await expect(trace).toHaveAttribute('open');
  await expect(page.locator('[data-trace-summary]')).toHaveAttribute('tabindex', '-1');
});

test('given the trace on a laptop, when a step cut off by the foot of the list is clicked, then the list does not move', async ({ dashboard, page }) => {
  seed(dashboard);
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.goto('/next/runs/run-01');
  await page.locator('[data-trace-summary]').click();
  const tree = page.getByRole('tree', { name: 'Trace steps' });
  await tree.scrollIntoViewIfNeeded();
  const box = (await tree.boundingBox())!;

  await page.mouse.click(box.x + 200, box.y + box.height - 3);

  await expect(page.locator('[data-step][aria-selected="true"]')).toHaveCount(1);
  expect(await tree.evaluate((element) => element.scrollTop)).toBe(0);
});

test('given the details beside the steps 3440 wide, when a step low in the pane is clicked, then the pane does not move', async ({ dashboard, page }) => {
  seed(dashboard);
  await page.setViewportSize({ width: 3440, height: 1440 });
  await page.goto('/next/runs/run-01');
  const trace = page.locator('[data-trace-section]');
  const box = (await trace.boundingBox())!;

  await page.mouse.click(box.x + 200, box.y + box.height - 60);

  await expect(page.locator('[data-step][aria-selected="true"]')).toHaveCount(1);
  expect(await trace.evaluate((element) => element.scrollTop)).toBe(0);
});

for (const start of [1728, 3840]) {
  test(`given a run page opened ${start} wide, when the screen is widened and narrowed to a laptop, then the trace is folded as before`, async ({ dashboard, page }) => {
    seed(dashboard);
    await page.setViewportSize({ width: start, height: 1000 });
    await page.goto('/next/runs/run-01');
    await expect(page.getByRole('status')).toHaveText('Live');
    const trace = page.locator('[data-trace-section]');
    await page.setViewportSize({ width: 3840, height: 1000 });
    await expect(trace).toHaveAttribute('open');
    record(dashboard, 'gen-late', 'Committing the change now.');
    await expect(page.locator('[data-activity-row]').first()).toContainText('Committing the change now.');

    await page.setViewportSize({ width: 1728, height: 1000 });

    await expect(trace).not.toHaveAttribute('open');
    await expect(page.locator('[data-trace-summary]')).not.toHaveAttribute('tabindex');
    record(dashboard, 'gen-later', 'Pushing the branch.');
    await expect(page.locator('[data-activity-row]').first()).toContainText('Pushing the branch.');
    await expect(trace).not.toHaveAttribute('open');
  });
}

test('given a trace the operator opened on a laptop, when the screen is widened and narrowed before an update, then the update leaves it open', async ({ dashboard, page }) => {
  seed(dashboard);
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.goto('/next/runs/run-01');
  await expect(page.getByRole('status')).toHaveText('Live');
  await page.locator('[data-trace-summary]').click();

  await page.setViewportSize({ width: 3840, height: 1000 });
  await expect(page.locator('[data-trace-summary]')).toHaveAttribute('tabindex', '-1');
  await page.setViewportSize({ width: 1728, height: 1000 });
  await expect(page.locator('[data-trace-summary]')).not.toHaveAttribute('tabindex');
  record(dashboard, 'gen-late', 'Committing the change now.');

  await expect(page.locator('[data-activity-row]').first()).toContainText('Committing the change now.');
  await expect(page.locator('[data-trace-section]')).toHaveAttribute('open');
});
