import { fingerprintHash } from '@forge/shared';
import type { ConfigFingerprint, RunRecord, Store } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const fingerprint: ConfigFingerprint = {
  model: 'anthropic/claude-sonnet-5.5',
  reasoningEffort: 'high',
  harnessArgs: ['--thinking', 'high'],
  harnessVersion: '1.0.0',
  promptTemplate: '3fa2c9d1',
  systemPrompt: 'a'.repeat(64),
  tools: 'b'.repeat(64),
  skills: 'c'.repeat(64),
};

const reskilled: ConfigFingerprint = { ...fingerprint, skills: 'd'.repeat(64) };

const workload = (id: string): RunRecord => ({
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
});

const record = (store: Store, id: string, config: ConfigFingerprint): void => {
  store.runs.insertRun(workload(id));
  store.runs.recordFingerprint(id, { fingerprint: config, hash: fingerprintHash(config), forgeGitSha: null, baseCommit: null });
};

for (const [name, viewport] of [['a phone', { width: 393, height: 852 }], ['a laptop', { width: 1728, height: 1000 }], ['an ultrawide screen', { width: 3840, height: 1500 }]] as const) {
  test(`given a cohort page under /next on ${name}, when another cohort is chosen to compare, then the changed field is marked and the page does not scroll sideways`, async ({ dashboard, page }) => {
    record(dashboard.store, 'one', fingerprint);
    record(dashboard.store, 'two', reskilled);
    await page.setViewportSize(viewport);
    const overflow = () => page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth);

    await page.goto(`/next/cohorts/${fingerprintHash(fingerprint)}`);
    await expect(page.locator('[data-field="skills"]')).toBeVisible();
    expect(await overflow()).toBe(0);
    await page.getByLabel('Compare against').selectOption(fingerprintHash(reskilled));
    await page.getByRole('button', { name: 'Compare' }).click();

    await expect(page).toHaveURL(new RegExp(`/next/cohorts/${fingerprintHash(fingerprint)}\\?against=${fingerprintHash(reskilled)}$`));
    await expect(page.locator('[data-field="skills"]')).toHaveAttribute('data-changed', 'true');
    expect(await overflow()).toBe(0);
    await page.screenshot({ path: `test-results/next-cohort-${viewport.width}.png`, fullPage: true });
  });
}
