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

const LONG = `npm test -- ${'--test-name-pattern=queue'.repeat(30)}`;

const overflowsSideways = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const { documentElement } = (globalThis as unknown as { document: { documentElement: { scrollWidth: number; clientWidth: number } } }).document;
    return documentElement.scrollWidth > documentElement.clientWidth;
  });

for (const [name, viewport] of [['a phone', { width: 393, height: 852 }], ['a laptop', { width: 1728, height: 1000 }], ['an ultrawide screen', { width: 3840, height: 1500 }]] as const) {
  test(`given a running workload's transcript open under /next on ${name}, when the workload writes a new event, then it shows without a reload and an opened tool call stays open`, async ({ dashboard, page }) => {
    await page.setViewportSize(viewport);
    dashboard.store.runs.insertRun(run);
    dashboard.appendEvents(
      'run-01.jsonl',
      say(`Looking at \`${LONG}\``),
      { type: 'tool_call', id: 'c1', name: 'bash', arguments: { command: LONG } },
      { type: 'tool_result', id: 'c1', isError: true, text: LONG },
    );
    await page.goto('/next/runs/run-01/transcript');
    await expect(page.locator('#live')).toHaveAttribute('data-state', 'live');
    await page.locator('[data-tool-call] summary').click();

    dashboard.appendEvents('run-01.jsonl', say('the new event'));

    await expect(page.getByText('the new event')).toBeVisible();
    await expect(page.locator('[data-tool-call]').getByText('Arguments')).toBeVisible();
    expect(await overflowsSideways(page)).toBe(false);
    await page.screenshot({ path: `test-results/next-transcript-${viewport.width}.png` });
  });
}

for (const [name, viewport] of [['a phone', { width: 393, height: 852 }], ['a laptop', { width: 1728, height: 1000 }], ['an ultrawide screen', { width: 3840, height: 1500 }]] as const) {
  test(`given a transcript under /next on ${name}, when tool calls are hidden and the address is opened again with script off, then they stay hidden and a subagent group opens without sideways scrolling`, async ({ dashboard, page, browser }) => {
    await page.setViewportSize(viewport);
    dashboard.store.runs.insertRun({ ...run, status: 'success', endTime: '2026-09-21T10:05:00.000Z' });
    dashboard.appendEvents(
      'run-01.jsonl',
      say('Reading the ticket.'),
      { type: 'tool_call', id: 'c1', name: 'bash', arguments: { command: 'ls' } },
      { type: 'tool_result', id: 'c1', isError: false, text: 'README.md' },
      { type: 'tool_call', id: 'sub', name: 'subagent', arguments: { task: `Review **${LONG}**`, cwd: `/srv/${'repository/'.repeat(30)}` } },
      { ...say(`Reviewing \`${LONG}\``), subagent: 'sub' } as HarnessEvent,
      { type: 'tool_call', id: 'c2', name: 'bash', arguments: { command: LONG }, subagent: 'sub' },
      { type: 'tool_result', id: 'c2', isError: true, text: LONG, subagent: 'sub' },
      { type: 'tool_result', id: 'sub', isError: false, text: 'Nothing to fix.' },
    );
    await page.goto('/next/runs/run-01/transcript');
    await page.locator('[data-subagent-group] > summary').click();
    await expect(page.locator('[data-subagent-group]').getByText('Nothing to fix.')).toBeVisible();
    expect(await overflowsSideways(page)).toBe(false);
    await page.screenshot({ path: `test-results/next-transcript-group-${viewport.width}.png` });

    await page.locator('[data-filter="messages"]').click();
    await expect(page.locator('[data-filter="messages"]')).toHaveAttribute('aria-current', 'page');

    const context = await browser.newContext({ javaScriptEnabled: false, viewport });
    const scriptless = await context.newPage();
    await scriptless.goto(page.url());
    for (const shown of [page, scriptless]) {
      await expect(shown.getByText('Reading the ticket.')).toBeVisible();
      await expect(shown.locator('[data-tool-call], [data-subagent-call]')).toHaveCount(0);
    }
    expect(await overflowsSideways(scriptless)).toBe(false);
    await scriptless.screenshot({ path: `test-results/next-transcript-filtered-${viewport.width}.png` });
    await context.close();
  });
}
