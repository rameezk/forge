import { fingerprintHash } from '@forge/shared';
import type { ConfigFingerprint, RunRecord, Store } from '@forge/shared';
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

const ticket = { repository: 'forge', number: 1251, url: 'https://github.com/rameezk/forge/issues/1251' };
const spec = { number: 1215, title: 'Dashboard redesign: an Overview, an activity strip and layouts for phone, laptop and ultrawide', url: 'https://github.com/rameezk/forge/issues/1215' };

const attempt = (store: Store, id: string, start: string, landed: boolean): void => {
  const end = new Date(Date.parse(start) + 600_000).toISOString();
  const run: RunRecord = {
    id,
    worker: 'builder',
    harness: 'pi',
    model: fingerprint.model,
    reasoningEffort: 'high',
    startTime: start,
    endTime: end,
    status: landed ? 'success' : 'error',
    costStatus: 'billed',
    costUsd: 12.345678,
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
    ticket,
    aliveAt: null,
    harnessStartTime: null,
    timeoutSeconds: null,
    maxCostUsd: null,
    exceededLimit: null,
    unrecognizedModel: null,
    counters: { toolCalls: 140, failedToolResults: 12, retries: 1, compactions: 0 },
  };
  store.runs.insertRun(run);
  store.runs.recordFingerprint(id, { fingerprint, hash: fingerprintHash(fingerprint), forgeGitSha: null, baseCommit: 'aaaaaaa1111111111111111111111111111111aa' });
  const started = store.workloads.startDispatch(ticket, id, start, 100, null, { title: 'All attempts opens under /next', spec });
  if (!('started' in started)) throw new Error('dispatch refused');
  store.workloads.endDispatch(
    started.started,
    landed ? { state: 'done', pullRequest: { number: 1320, url: 'https://github.com/rameezk/forge/pull/1320' } } : { state: 'failed', reason: 'check-failed', detail: 'the check nix-flake-check-with-a-very-long-name-that-cannot-break-at-spaces failed' },
    end,
  );
  if (landed) store.workloads.recordPullRequest(started.started, { state: 'merged', settledAt: end, rework: 0 });
};

const overflowsSideways = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const { document } = globalThis as unknown as { document: { documentElement: { scrollWidth: number; clientWidth: number }; querySelector(selector: string): { scrollWidth: number; clientWidth: number } } };
    return [document.documentElement, document.querySelector('[data-attempts-table]')].some(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth);
  });

const spilled = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const { document } = globalThis as unknown as {
      document: { querySelectorAll(selector: string): Iterable<{ scrollWidth: number; clientWidth: number; textContent: string; getClientRects(): ArrayLike<unknown> }> };
    };
    const cells = [...document.querySelectorAll('[data-attempts-table] td')].filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth);
    const figures = [...document.querySelectorAll('[data-attempts-table] time, [data-attempts-table] [data-counter], [data-cost], [data-attempts-table] [title^="aaaaaaa"]')].filter((figure) => figure.getClientRects().length > 1);
    return [...cells, ...figures].map(({ textContent }) => textContent.trim());
  });

for (const [name, width, height] of [['a phone', 393, 852], ['the narrowest laptop', 1024, 800], ['a laptop', 1728, 1000], ['an ultrawide screen', 3840, 1500]] as const) {
  test(`given the All attempts page under /next on ${name}, when a row is clicked away from its link, then its run opens and nothing scrolled sideways`, async ({ dashboard, page }) => {
    await page.setViewportSize({ width, height });
    attempt(dashboard.store, 'first', '2026-09-21T10:00:00.000Z', false);
    attempt(dashboard.store, 'second', '2026-09-22T10:00:00.000Z', true);
    await page.goto('/next/tickets/forge/1251');
    await page.evaluate('document.fonts.ready');

    await expect(page.locator('[data-attempt]')).toHaveCount(2);
    expect(await overflowsSideways(page)).toBe(false);
    expect(await spilled(page)).toEqual([]);
    await page.screenshot({ path: `test-results/next-attempts-${width}.png` });

    await page.locator('[data-attempt="first"] [data-field="duration"]').click({ force: true });

    await expect(page).toHaveURL(/\/next\/runs\/first$/);
  });
}
