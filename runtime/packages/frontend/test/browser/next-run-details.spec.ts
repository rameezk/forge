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
  status: 'success',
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
  error: null,
  ticket: { repository: 'forge', number: 1161, url: 'https://github.com/rameezk/forge/issues/1161' },
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: 7200,
  maxCostUsd: 5,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: { toolCalls: 22, failedToolResults: 1, retries: 0, compactions: 0 },
};

test('given a phone, when a run page is opened under /next, then its activity comes before its run details, which are folded', async ({ dashboard, page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  dashboard.store.runs.insertRun(run);

  await page.goto('/next/runs/run-01');

  const details = page.locator('[data-run-details]');
  await expect(details).not.toHaveAttribute('open');
  const activity = (await page.locator('[data-activity]').boundingBox())!;
  expect((await details.boundingBox())!.y).toBeGreaterThan(activity.y + activity.height - 1);
  await details.locator('summary').click();
  await expect(details.locator('[data-harness]')).toBeVisible();
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

for (const [size, width, height, pane] of [['a laptop', 1728, 1000, '[data-run-side]'], ['an ultrawide screen', 3840, 1500, '[data-run-figures]']] as const) {
  test(`given ${size}, when the run details are longer than the screen, then their pane scrolls and the page does not`, async ({ dashboard, page }) => {
    await page.setViewportSize({ width, height });
    dashboard.store.runs.insertRun(run);
    for (let index = 0; index < 80; index += 1) {
      dashboard.store.runs.recordSkillLoad({ runId: 'run-01', skill: `skill-${index}`, source: 'prompt', subagent: null, coverage: null, loadedAt: run.startTime });
    }

    await page.goto('/next/runs/run-01');

    await expect(page.locator('[data-run-details]')).toHaveAttribute('open');
    const side = page.locator(pane);
    expect(await side.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
    for (const axis of [['scrollHeight', 'clientHeight'], ['scrollWidth', 'clientWidth']] as const) {
      expect(await page.locator('html').evaluate((element, [all, shown]) => element[all] - element[shown], axis)).toBe(0);
    }
  });
}
