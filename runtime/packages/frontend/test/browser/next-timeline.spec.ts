import type { Store, Ticket } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const url = (number: number): string => `https://github.com/rameezk/forge/issues/${number}`;

const ticket = (number: number, title: string, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title,
  url: url(number),
  parent: { number: 1215, title: 'Dashboard redesign', url: url(1215) },
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...overrides,
});

const seed = (store: Store) => {
  const polled = { polledAt: new Date().toISOString(), closed: [], requests: [] };
  store.frontier.replaceFrontier({
    ...polled,
    repository: 'forge',
    github: 'rameezk/forge',
    tickets: [
      ticket(1231, 'The Overview shows a timeline of running work, then queued tickets in start order'),
      ticket(1232, 'Each queued ticket on the Overview shows its urgency and where it came from'),
      ticket(1233, 'A marker shows where the free review places run out'),
    ],
  });
  store.frontier.replaceFrontier({ ...polled, repository: 'almanac', github: 'rameezk/almanac', tickets: [ticket(41, 'Sunrise times follow daylight saving changes', { parent: null })] });
  store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: [] });
  store.frontier.recordBranchRules({ repository: 'almanac', github: 'rameezk/almanac', failures: ['its default branch does not require an approving review'] });
  store.runs.insertRun({ id: 'run-1231', worker: 'builder', harness: 'pi', model: 'z-ai/glm-5', reasoningEffort: null, startTime: new Date(Date.now() - 29 * 60_000).toISOString(), endTime: null, status: 'running', costStatus: 'billed', costUsd: 0, costEstimated: false, unconfirmedEstimateUsd: 0, listPrice: null, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, transcriptRef: 'run-1231.jsonl', sessionId: null, error: null, ticket: null, aliveAt: new Date().toISOString(), harnessStartTime: null, timeoutSeconds: null, maxCostUsd: null, exceededLimit: null, unrecognizedModel: null, counters: null });
  expect('started' in store.workloads.startDispatch({ repository: 'forge', number: 1231, url: url(1231) }, 'run-1231', new Date().toISOString(), 10, null)).toBe(true);
};

for (const viewport of [{ width: 393, height: 852 }, { width: 1728, height: 600 }, { width: 3840, height: 1500 }]) {
  test(`given a timeline ${viewport.width} wide, when the operator follows the waiting for a slot figure, then the group's heading is in view and nothing scrolls sideways`, async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.setViewportSize(viewport);
    await page.goto('/next');
    const heading = page.getByRole('region', { name: 'Running, then waiting for a slot' }).getByRole('heading');

    await page.getByRole('link', { name: /waiting for a slot/ }).click();

    await expect(page).toHaveURL(/#with-forge$/);
    await expect(heading).toBeInViewport({ ratio: 1 });
    await heading.click({ trial: true });
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await expect(page.getByRole('link', { name: 'Open run' })).toHaveAttribute('href', '/next/runs/run-1231');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${viewport.width}.png`, fullPage: viewport.width !== 3840 });
  });
}
