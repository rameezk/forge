import type { Store } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const LONG = 'a_very_long_ticket_title_without_any_break_'.repeat(3);

const issueUrl = (number: number): string => `https://github.com/rameezk/forge/issues/${number}`;

const seed = (store: Store) => {
  const numbers = Array.from({ length: 9 }, (_, index) => index + 2);
  const now = new Date().toISOString();
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: now,
    requests: [],
    tickets: numbers.map((number) => ({
      number,
      title: number === 2 ? LONG : `Blocked ${number}`,
      url: issueUrl(number),
      parent: { number: 80, title: 'Routes that work offline', url: issueUrl(80) },
      createdAt: now,
      forgeReady: true,
      blocked: true,
      forHuman: false,
      unreadableBlockers: 2,
      blockedBy: [{ github: `rameezk/${LONG}`, number: 1, url: issueUrl(1) }],
      assignees: [],
    })),
    closed: numbers.map((number) => ({ number: number + 20, title: number === 5 ? LONG : `Closed ${number}`, url: issueUrl(number + 20), parent: null, createdAt: now, closedAt: now, forHuman: false })),
  });
};

for (const [width, height] of [[393, 852], [1728, 1000], [3840, 1500]] as const) {
  test(`given long groups ${width} wide, when the operator follows the summary figures and shows all, then each group lands in view and nothing scrolls sideways`, async ({ dashboard, page }) => {
    seed(dashboard.store);
    await page.setViewportSize({ width, height });
    await page.goto('/next');
    const summary = page.getByRole('region', { name: 'Summary' });

    for (const [figure, name, last] of [[/blocked/, 'Blocked', 'Blocked 10'], [/tickets landed/, 'Done', 'Closed 2']] as const) {
      await summary.getByRole('link', { name: figure }).click();
      const group = page.getByRole('region', { name, exact: true });
      await expect(group.getByRole('heading', { name })).toBeInViewport();
      await expect(group.getByRole('link', { name: last, exact: true })).toBeHidden();
      await group.getByText('Show all 9').click();
      await expect(group.getByRole('link', { name: last, exact: true })).toBeVisible();
    }

    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/after-${width}.png`, fullPage: true });
  });
}
