import type { Page } from '@playwright/test';
import type { HarnessEvent, RunRecord } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const usage = { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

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

const say = (text: string): HarnessEvent => ({ type: 'message', role: 'assistant', text, usage, generationId: null, timestamp: '2026-09-21T10:00:05.000Z' }) as HarnessEvent;

const toolCall = (id: string, command: string): HarnessEvent => ({ type: 'tool_call', id, name: 'bash', arguments: { command } });

const LONG = 'The phone check fails only because the rows carry no data attribute yet. '.repeat(20);

const seed = (dashboard: { store: { runs: { insertRun: (run: RunRecord) => void } }; appendEvents: (ref: string, ...events: HarnessEvent[]) => void }): void => {
  dashboard.store.runs.insertRun(run);
  dashboard.appendEvents(
    'run-01.jsonl',
    ...Array.from({ length: 30 }, (_, index) => say(`step ${index + 1}`)),
    toolCall('c1', `npm test -- ${'--test-name-pattern queue '.repeat(20)}`),
    say(LONG),
  );
};

const linesOf = (page: Page, selector: string): Promise<number> =>
  page.locator(selector).first().evaluate((element) => {
    const { getComputedStyle } = globalThis as unknown as { getComputedStyle(element: unknown): { lineHeight: string } };
    return (element as unknown as { offsetHeight: number }).offsetHeight / parseFloat(getComputedStyle(element).lineHeight);
  });

const overflow = (page: Page) =>
  page.locator('html').evaluate((element) => ({ down: element.scrollHeight - element.clientHeight, sideways: element.scrollWidth - element.clientWidth }));

const SIZES = [
  { name: 'phone', width: 393, height: 852 },
  { name: 'laptop', width: 1728, height: 1000 },
  { name: 'ultrawide', width: 3840, height: 1500 },
];

for (const { name, width, height } of SIZES) {
  test(`given a running workload on ${name} whose narration is long, when its run page is opened under /next, then the narration takes three lines and a tool call one`, async ({ dashboard, page }) => {
    seed(dashboard);
    await page.setViewportSize({ width, height });

    await page.goto('/next/runs/run-01');

    expect(await linesOf(page, '[data-activity-row][data-kind="assistant"] [data-activity-text]')).toBe(3);
    const argument = page.locator('[data-tool-argument]');
    expect(await argument.evaluate((element) => (element as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth > (element as unknown as { clientWidth: number }).clientWidth)).toBe(true);
    expect((await argument.boundingBox())!.height).toBeLessThan(24);
    expect((await overflow(page)).sideways).toBe(0);
  });
}

for (const { name, width, height } of SIZES.slice(1)) {
  test(`given a long transcript on ${name}, when its run page is opened under /next, then the page fits the screen and the recent activity scrolls on its own`, async ({ dashboard, page }) => {
    seed(dashboard);
    await page.setViewportSize({ width, height });

    await page.goto('/next/runs/run-01');

    expect(await overflow(page)).toEqual({ down: 0, sideways: 0 });
    expect(await page.locator('[data-activity-rows]').evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    const tiles = (await page.locator('[data-tiles]').boundingBox())!;
    const activity = (await page.locator('[data-activity]').boundingBox())!;
    expect(activity.y + activity.height).toBeLessThanOrEqual(height);
    if (name === 'ultrawide') expect(tiles.x + tiles.width).toBeLessThanOrEqual(activity.x);
    else {
      const side = (await page.locator('[data-run-side]').boundingBox())!;
      expect(side.x + side.width).toBeLessThanOrEqual(activity.x);
      expect(activity.x + activity.width).toBeCloseTo(tiles.x + tiles.width, 0);
    }
  });
}

test('given a phone, when a run page with a long transcript is opened under /next, then the recent activity lists the latest five and links to the full transcript', async ({ dashboard, page }) => {
  seed(dashboard);
  await page.setViewportSize({ width: 393, height: 852 });

  await page.goto('/next/runs/run-01');

  await expect(page.locator('[data-activity-row]:visible')).toHaveCount(5);
  await expect(page.getByRole('link', { name: 'Open full transcript' })).toHaveAttribute('href', '/next/runs/run-01/transcript');
});

test("given a running workload's page open under /next, when it writes a new event, then the event shows at the top without a reload", async ({ dashboard, page }) => {
  seed(dashboard);
  await page.goto('/next/runs/run-01');
  await expect(page.getByRole('status')).toHaveText('Live');
  await page.evaluate(() => {
    (globalThis as unknown as { unreloaded: boolean }).unreloaded = true;
  });

  dashboard.appendEvents('run-01.jsonl', say('Committing the change now.'));

  await expect(page.locator('[data-activity-row]').first()).toContainText('Committing the change now.');
  expect(await page.evaluate(() => (globalThis as unknown as { unreloaded?: boolean }).unreloaded)).toBe(true);
});

test('given a short laptop screen, when a run page with a long transcript is opened under /next, then the recent activity keeps a usable height and the page keeps its space below it', async ({ dashboard, page }) => {
  seed(dashboard);
  await page.setViewportSize({ width: 1024, height: 700 });

  await page.goto('/next/runs/run-01');
  await page.mouse.wheel(0, 2000);

  const activity = page.locator('[data-activity]');
  expect((await activity.boundingBox())!.height).toBeGreaterThanOrEqual(300);
  await expect.poll(async () => 700 - (await activity.boundingBox())!.y - (await activity.boundingBox())!.height).toBeGreaterThanOrEqual(20);
});
