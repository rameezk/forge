import type { Page } from '@playwright/test';
import type { RunRecord, Store, Ticket } from '@forge/shared';
import { drawSample } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const blocker = (number: number) => ({ github: 'rameezk/forge', number, url: `https://github.com/rameezk/forge/issues/${number}` });

const ticket = (number: number): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: '2026-09-20T10:00:00Z',
  forgeReady: false,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0, blockedBy: [], assignees: [],
});

const seed = (store: Store, tickets: Ticket[]) =>
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-21T10:00:00.000Z', closed: [], requests: [], tickets });

const spec = (number: number) => ({ number, title: `Spec ${number}`, url: `https://github.com/rameezk/forge/issues/${number}` });

const stagedTickets = (): Ticket[] => [
  ticket(1),
  { ...ticket(2), forHuman: true },
  { ...ticket(3), blocked: true, blockedBy: [blocker(9)] },
];

const stagesOf = (scope: ReturnType<Page['locator']>) =>
  scope.locator('[data-column]:visible').evaluateAll((columns) =>
    columns.map((column) => ({
      key: column.getAttribute('data-column'),
      header: [column.querySelector('[data-stage-title]'), column.querySelector('[data-stage-count]'), column.querySelector('[data-stage-subtitle]')].flatMap((part) => (part === null ? [] : [part.textContent])).join(' '),
      cards: column.querySelectorAll('[data-ticket]').length,
      cardWidth: Math.round(column.querySelector('[data-ticket]')!.getBoundingClientRect().width),
      columnWidth: Math.round(column.getBoundingClientRect().width),
    })),
  );

test.describe('on a narrow screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('given a phone-width screen and a lane with cards in some stages, when the Board is opened, then the lane lists only its non-empty stages top to bottom in column order, each with its header and full-width cards, and nothing scrolls sideways', async ({ dashboard, page }) => {
    seed(dashboard.store, stagedTickets());

    await page.goto('/');

    await expect(page.locator('[data-column-header]:visible')).toHaveCount(0);
    const stages = await stagesOf(page.locator('[data-repository="forge"]'));
    expect(stages.map(({ key }) => key)).toEqual(['blocked', 'ready-for-human', 'ready-for-agent']);
    expect(stages.map(({ header }) => header)).toEqual([
      'Blocked 1 Waiting on open blockers',
      'Ready for human 1 Needs a human in the loop',
      'Ready for agent 1 Not handed off yet',
    ]);
    for (const { cardWidth, columnWidth } of stages) {
      expect(columnWidth).toBeGreaterThan(300);
      expect(columnWidth - cardWidth).toBeLessThanOrEqual(20);
    }
    const tops = await page.locator('[data-column]:visible').evaluateAll((columns) => columns.map((column) => Math.round(column.getBoundingClientRect().top)));
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(new Set(tops).size).toBe(3);
    expect(await page.locator('[data-board]').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });

  test('given a phone-width screen, when the Board is opened, then the person icon marks the human stages and every stage header keeps its title whole', async ({ dashboard, page }) => {
    seed(dashboard.store, stagedTickets());

    await page.goto('/');

    const headers = await page.locator('[data-stage-header]:visible').evaluateAll((elements) =>
      elements.map((header) => ({
        person: header.querySelector('svg') !== null,
        titleClipped: header.querySelector('[data-stage-title]')!.scrollWidth > header.querySelector('[data-stage-title]')!.clientWidth,
      })),
    );
    expect(headers.map(({ person }) => person)).toEqual([false, true, false]);
    expect(headers.some(({ titleClipped }) => titleClipped)).toBe(false);
  });

  test('given a phone-width screen with tickets under two specs plus a loose one, when the Board is opened with Group by Spec, then each spec band appears with No spec last and only that spec\'s non-empty stages appear under a compact title-and-count header', async ({ dashboard, page }) => {
    seed(dashboard.store, [
      { ...ticket(1), parent: spec(20) },
      { ...ticket(2), parent: spec(20), forHuman: true },
      { ...ticket(3), parent: spec(10), blocked: true, blockedBy: [blocker(9)] },
      ticket(4),
    ]);

    await page.goto('/?group=spec');

    const bands = await page.locator('[data-spec-band]').evaluateAll((elements) => elements.map((band) => band.getAttribute('data-spec-band')));
    expect(bands).toEqual(['10', '20', 'none']);
    const stages = await Promise.all(bands.map((band) => stagesOf(page.locator(`[data-spec-band="${band}"]`))));
    expect(stages.map((list) => list.map(({ key, header }) => [key, header]))).toEqual([
      [['blocked', 'Blocked 1']],
      [['ready-for-human', 'Ready for human 1'], ['ready-for-agent', 'Ready for agent 1']],
      [['ready-for-agent', 'Ready for agent 1']],
    ]);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    expect(await page.locator('[data-board]').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });
});

test.describe('on a 640px screen', () => {
  test.use({ viewport: { width: 640, height: 800 } });

  test('given a 640px viewport, when the Board is opened, then it shows the nine-column layout, not the stacked one', async ({ dashboard, page }) => {
    seed(dashboard.store, stagedTickets());

    await page.goto('/');

    await expect(page.locator('[data-column-header]:visible')).toHaveCount(9);
    await expect(page.locator('[data-stage-header]:visible')).toHaveCount(0);
    const tops = await page.locator('[data-column]:visible').evaluateAll((columns) => columns.map((column) => Math.round(column.getBoundingClientRect().top)));
    expect(tops).toHaveLength(9);
    expect(new Set(tops).size).toBe(1);
  });
});

test.describe('on a desktop screen', () => {
  test.use({ viewport: { width: 1600, height: 800 } });

  test('given the Board on a desktop screen, when it is opened, then the page title sits clear of the header', async ({ dashboard, page }) => {
    dashboard.store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-21T10:00:00.000Z', closed: [], requests: [], tickets: [ticket(1)] });

    await page.goto('/');

    await expect.poll(async () => {
      const header = await page.getByRole('banner').boundingBox();
      const title = await page.locator('h1').boundingBox();
      return header && title ? title.y - (header.y + header.height) : -1;
    }).toBeGreaterThanOrEqual(24);
  });

  test('given the Board on a desktop screen, when it is opened, then the headers read as one set, the mockup height: counts flush right, icons 6px left of the count and centred on the title, titles at the left padding', async ({ dashboard, page }) => {
    dashboard.store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-21T10:00:00.000Z', closed: [], requests: [], tickets: [ticket(1)] });

    await page.goto('/');

    const headers = await page.locator('[data-column-header]').evaluateAll((elements) =>
      elements.map((header) => {
        const box = header.getBoundingClientRect();
        const view = header.ownerDocument.defaultView!;
        const style = view.getComputedStyle(header);
        const total = header.querySelector('[data-column-total]')!.getBoundingClientRect();
        const title = header.querySelector('[data-column-title]')!;
        const titleBox = title.getBoundingClientRect();
        const icon = header.querySelector('[data-person]')?.getBoundingClientRect();
        const titleStyle = view.getComputedStyle(title);
        const context = header.ownerDocument.createElement('canvas').getContext('2d')!;
        context.font = `${titleStyle.fontWeight} ${titleStyle.fontSize} ${titleStyle.fontFamily}`;
        const metrics = context.measureText(title.textContent!.toUpperCase());
        const lineHeight = parseFloat(titleStyle.lineHeight);
        const baseline = titleBox.top + (lineHeight - (metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent)) / 2 + metrics.fontBoundingBoxAscent;
        const glyphCentre = baseline - (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
        const subtitle = header.querySelector('[data-column-subtitle]')!;
        return {
          height: box.height,
          totalGap: box.right - total.right,
          titleOffset: titleBox.left - box.left - parseFloat(style.borderLeftWidth) - parseFloat(style.paddingLeft),
          titleClipped: title.scrollWidth > title.clientWidth,
          subtitleLines: Math.round(subtitle.getBoundingClientRect().height / parseFloat(view.getComputedStyle(subtitle).lineHeight)),
          icon: icon ? { gap: total.left - icon.right, centre: icon.top + icon.height / 2 - glyphCentre } : null,
        };
      }),
    );
    expect(headers).toHaveLength(9);
    expect(headers.map(({ height }) => Math.round(height))).toEqual(Array(9).fill(69));
    expect(new Set(headers.map(({ totalGap }) => Math.round(totalGap))).size).toBe(1);
    for (const header of headers) {
      expect(header.titleOffset).toBeCloseTo(0, 0);
      expect(header.titleClipped).toBe(false);
      expect(header.subtitleLines).toBe(1);
    }
    const icons = headers.flatMap(({ icon }) => (icon ? [icon] : []));
    expect(icons).toHaveLength(3);
    for (const icon of icons) {
      expect(icon.gap).toBeCloseTo(6, 0);
      expect(Math.abs(icon.centre)).toBeLessThanOrEqual(0.5);
    }
  });
});

test.describe('lane collapsing', () => {
  test.use({ viewport: { width: 1600, height: 800 } });

  test('given a lane with cards, when its header is clicked and later activated with Enter, then it collapses to its non-zero counts and expands again', async ({ dashboard, page }) => {
    seed(dashboard.store, [ticket(1), ticket(2)]);
    await page.goto('/');
    const header = page.locator('[data-lane-toggle]');

    await expect(page.locator('[data-ticket]:visible')).toHaveCount(2);
    await header.click();
    await expect(page.locator('[data-ticket]:visible')).toHaveCount(0);
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-lane-count]')).toHaveText(['Ready for agent 2']);

    await header.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-ticket]:visible')).toHaveCount(2);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-lane-count]')).toBeHidden();

    await page.keyboard.press('Space');
    await expect(page.locator('[data-ticket]:visible')).toHaveCount(0);
  });

  test('given a collapsed lane, when the page reloads and a live update adds a ticket, then the lane stays collapsed', async ({ dashboard, page }) => {
    seed(dashboard.store, [ticket(1)]);
    await page.goto('/');
    await page.locator('[data-lane-toggle]').click();

    await page.reload();
    await expect(page.locator('[data-lane-toggle]')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-ticket]:visible')).toHaveCount(0);

    seed(dashboard.store, [ticket(1), ticket(2)]);
    await expect(page.locator('[data-lane-count]')).toHaveText(['Ready for agent 2']);
    await expect(page.locator('[data-ticket]:visible')).toHaveCount(0);
  });

  test('given a repository with nothing on the board and no remembered state, when the Board loads, then its lane is collapsed and says it has nothing in flight', async ({ dashboard, page }) => {
    seed(dashboard.store, []);
    await page.goto('/');

    await expect(page.locator('[data-lane-toggle]')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-lane-empty]')).toBeVisible();
    await expect(page.locator('[data-column="done"]')).toBeHidden();
  });
});

test.describe('grouping by spec', () => {
  const specTicket = (number: number, spec: number) => ({ ...ticket(number), parent: { number: spec, title: `Spec ${spec}`, url: `https://github.com/rameezk/forge/issues/${spec}` } });

  test('given the Board open at /?group=spec, when a live update arrives, then the Board is still grouped and the control still shows Spec', async ({ dashboard, page }) => {
    seed(dashboard.store, [specTicket(1, 440)]);
    await page.goto('/?group=spec');
    await expect(page.locator('[data-spec-band]')).toHaveCount(1);

    seed(dashboard.store, [specTicket(1, 440), specTicket(2, 455)]);

    await expect(page.locator('[data-spec-band]')).toHaveCount(2);
    await expect(page.locator('[data-group-control] [aria-current]')).toHaveText('Spec');
    await expect(page).toHaveURL(/\/\?group=spec$/);
  });

  test('given the Board, when Spec is chosen in the grouping control, then the URL becomes /?group=spec and the lane shows bands', async ({ dashboard, page }) => {
    seed(dashboard.store, [specTicket(1, 440)]);
    await page.goto('/');

    await page.locator('[data-group-control]').getByText('Spec').click();

    await expect(page).toHaveURL(/\/\?group=spec$/);
    await expect(page.locator('[data-spec-band]')).toHaveCount(1);
  });
});

const crowd = (store: Store, repository: string, count: number, title = 'Ticket') =>
  store.frontier.replaceFrontier({
    repository,
    github: `rameezk/${repository}`,
    polledAt: '2026-09-21T10:00:00.000Z',
    closed: [],
    requests: [],
    tickets: Array.from({ length: count }, (_, index) => ({ ...ticket(index + 1), title: `${title} ${index + 1}` })),
  });

test.describe('the board box', () => {
  test.use({ viewport: { width: 1600, height: 800 } });

  test('given a Board with enough tickets to overflow its box, when the box is scrolled down by 500px, then the column header row stays put and the page has not scrolled', async ({ dashboard, page }) => {
    crowd(dashboard.store, 'forge', 40);
    crowd(dashboard.store, 'other', 40);
    await page.goto('/');
    const header = page.locator('[data-column-header]').first();
    const before = await header.boundingBox();

    await page.locator('[data-board]').evaluate((element) => element.scrollTo({ top: 500 }));

    expect(await page.locator('[data-board]').evaluate((element) => element.scrollTop)).toBe(500);
    expect((await header.boundingBox())!.y).toBe(before!.y);
    expect(await page.locator('html').evaluate((element) => element.scrollTop)).toBe(0);
    expect(await page.locator('html').evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  });

  const attemptedCrowd = (store: Store, count: number) => {
    store.frontier.replaceFrontier({
      repository: 'forge',
      github: 'rameezk/forge',
      polledAt: '2026-09-21T10:00:00.000Z',
      closed: [],
      requests: [],
      tickets: Array.from({ length: count }, (_, index) => ({
        ...ticket(index + 1),
        assignees: [{ login: 'octocat', avatarUrl: 'https://avatars.githubusercontent.com/u/583231' }],
      })),
    });
    for (let number = 1; number <= count; number += 1) {
      store.runs.insertRun(runRecord(`run-${number}`));
      const started = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), 100, null);
      if (!('started' in started)) throw new Error('dispatch refused');
    }
  };

  const CARD_CONTENTS = '[data-ticket] a:not([data-card-link]), [data-ticket] [data-assignee]';

  test('given a Board whose cards have ticket links, attempts links and assignee avatars, when the box is scrolled down by 500px, then wherever the column header row sits over one of them the browser draws the header', async ({ dashboard, page }) => {
    attemptedCrowd(dashboard.store, 40);
    await page.goto('/');

    await page.locator('[data-board]').evaluate((element) => element.scrollTo({ top: 500 }));

    const covered = await page.locator('[data-column-header]').first().evaluate((first, selector) => {
      const row = first.parentElement!.getBoundingClientRect();
      return [...first.ownerDocument.querySelectorAll(selector)].flatMap((element) => {
        const box = element.getBoundingClientRect();
        const left = Math.max(box.left, row.left);
        const right = Math.min(box.right, row.right);
        const top = Math.max(box.top, row.top);
        const bottom = Math.min(box.bottom, row.bottom);
        if (left >= right || top >= bottom) return [];
        const drawn = first.ownerDocument.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        return [{ element: element.tagName, drawnByCard: drawn!.closest('[data-ticket]') !== null, drawnByHeader: first.parentElement!.contains(drawn) }];
      });
    }, CARD_CONTENTS);

    expect(covered.length).toBeGreaterThan(0);
    expect(covered.filter((point) => point.drawnByCard || !point.drawnByHeader)).toEqual([]);
  });

  test('given a Board card with a ticket link, an attempts link and an assignee avatar, when the Board has not been scrolled, then at each of them the browser draws the element itself and not the full-card click target', async ({ dashboard, page }) => {
    attemptedCrowd(dashboard.store, 3);
    await page.goto('/');

    const drawn = await page.locator('[data-ticket="1"]').evaluate((card) => {
      const contents = [...card.querySelectorAll('a[href^="https://github.com/"], [data-attempts], [data-assignee]')];
      return contents.map((element) => {
        const box = element.getBoundingClientRect();
        const top = card.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { element: element.tagName, itself: top !== null && element.contains(top) };
      });
    });

    expect(drawn.map((point) => point.element).sort()).toEqual(['A', 'A', 'IMG']);
    expect(drawn.filter((point) => !point.itself)).toEqual([]);
  });

  test('given the Board on a desktop screen, when it is opened, then the board box ends at the bottom padding above the footer', async ({ dashboard, page }) => {
    crowd(dashboard.store, 'forge', 40);
    await page.goto('/');

    const gap = await page.locator('[data-board]').evaluate((board) => {
      const view = board.ownerDocument.defaultView!;
      const footer = board.ownerDocument.querySelector('footer')!.getBoundingClientRect();
      const padding = parseFloat(view.getComputedStyle(board.ownerDocument.querySelector('main')!).paddingBottom);
      return { toFooter: footer.top - board.getBoundingClientRect().bottom - padding, footerToViewport: view.innerHeight - footer.bottom };
    });
    expect(gap.toFooter).toBeCloseTo(0, 0);
    expect(gap.footerToViewport).toBeCloseTo(0, 0);
  });

  test('given the board box scrolled down and sideways, when a live update changes a card, then both scroll offsets are unchanged', async ({ dashboard, page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    crowd(dashboard.store, 'forge', 40);
    await page.goto('/');
    await page.locator('[data-board]').evaluate((element) => element.scrollTo({ top: 300, left: 200 }));
    const offsets = () => page.locator('[data-board]').evaluate((element) => [element.scrollTop, element.scrollLeft]);
    expect(await offsets()).toEqual([300, 200]);

    crowd(dashboard.store, 'forge', 40, 'Renamed');

    await expect(page.locator('[data-ticket="1"]')).toContainText('Renamed 1');
    expect(await offsets()).toEqual([300, 200]);
  });

  test('given repository lanes, one expanded and one collapsed, when the Board is opened, then each chevron is vertically centred on its repository name', async ({ dashboard, page }) => {
    crowd(dashboard.store, 'forge', 2);
    crowd(dashboard.store, 'other', 0);
    await page.goto('/');

    const offsets = await page.locator('[data-repository]').evaluateAll((lanes) =>
      lanes.map((lane) => {
        const chevron = lane.querySelector('[data-lane-chevron]')!.getBoundingClientRect();
        const name = lane.querySelector('h2')!.getBoundingClientRect();
        return { collapsed: lane.hasAttribute('data-collapsed'), offset: chevron.top + chevron.height / 2 - (name.top + name.height / 2) };
      }),
    );
    expect(offsets.map(({ collapsed }) => collapsed).sort()).toEqual([false, true]);
    for (const { offset } of offsets) expect(Math.abs(offset)).toBeLessThanOrEqual(0.5);
  });
});

test.describe('the board box on a narrow screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('given a phone viewport, when the Board is opened, then the box ends above the footer and the lane header fits inside the box beside its scrollbar', async ({ dashboard, page }) => {
    crowd(dashboard.store, 'forge', 40);
    await page.goto('/');

    const fit = await page.locator('[data-board]').evaluate((board) => {
      const document = board.ownerDocument;
      const view = document.defaultView!;
      const footer = document.querySelector('footer')!.getBoundingClientRect();
      const padding = parseFloat(view.getComputedStyle(document.querySelector('main')!).paddingBottom);
      const box = board.getBoundingClientRect();
      const header = document.querySelector('[data-lane-toggle]')!.getBoundingClientRect();
      return { toFooter: footer.top - box.bottom - padding, overhang: header.right - (box.left + board.clientLeft + board.clientWidth) };
    });
    expect(fit.toFooter).toBeCloseTo(0, 0);
    expect(fit.overhang).toBeLessThanOrEqual(0);
  });
});

const GUTTER = 32;
const MIN_COLUMN = 136;

const boardFit = (page: Page) =>
  page.locator('[data-board]').evaluate((board) => {
    const document = board.ownerDocument;
    const box = board.getBoundingClientRect();
    const widths = [...document.querySelectorAll('[data-column-header]')].map((header) => header.getBoundingClientRect().width);
    const inner = (selector: string) => document.querySelector(selector)!.firstElementChild!.getBoundingClientRect().width;
    return {
      viewport: document.documentElement.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      boxWidth: box.width,
      boxOverflow: board.scrollWidth - board.clientWidth,
      columns: widths,
      header: inner('header'),
      footer: inner('footer'),
    };
  });

for (const width of [3440, 1920]) {
  test.describe(`on a ${width}px screen`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`given a ${width}px viewport, when the Board is opened, then the board, header and footer span the viewport less the gutter, the nine columns share it equally and nothing scrolls sideways`, async ({ dashboard, page }) => {
      seed(dashboard.store, [ticket(1)]);
      await page.goto('/');
      await expect(page.locator('[data-column-header]')).toHaveCount(9);

      const fit = await boardFit(page);

      expect(fit.boxWidth).toBeCloseTo(width - GUTTER, 0);
      expect(fit.header).toBeCloseTo(width, 0);
      expect(fit.footer).toBeCloseTo(width, 0);
      expect(fit.boxOverflow).toBe(0);
      expect(fit.pageOverflow).toBe(0);
      expect(fit.columns).toHaveLength(9);
      for (const column of fit.columns) expect(column).toBeCloseTo(fit.columns[0]!, 0);
      expect(fit.columns[0]).toBeGreaterThan((width - GUTTER) / 9 - 4);
    });
  });
}

test.describe('on a laptop screen', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('given a 1280px viewport, when the Board is opened, then all nine columns are visible and the box does not scroll sideways', async ({ dashboard, page }) => {
    seed(dashboard.store, [ticket(1)]);
    await page.goto('/');
    await expect(page.locator('[data-column-header]')).toHaveCount(9);

    const fit = await boardFit(page);

    expect(fit.boxOverflow).toBe(0);
    expect(fit.pageOverflow).toBe(0);
    for (const column of fit.columns) expect(column).toBeGreaterThanOrEqual(MIN_COLUMN);
  });
});

test.describe('on a narrow laptop screen', () => {
  test.use({ viewport: { width: 1000, height: 800 } });

  test('given a 1000px viewport, when the Board is opened, then the columns keep their minimum width, the box scrolls sideways and the page does not', async ({ dashboard, page }) => {
    seed(dashboard.store, [ticket(1)]);
    await page.goto('/');
    await expect(page.locator('[data-column-header]')).toHaveCount(9);

    const fit = await boardFit(page);

    expect(fit.boxOverflow).toBeGreaterThan(0);
    expect(fit.pageOverflow).toBe(0);
    for (const column of fit.columns) expect(column).toBeCloseTo(MIN_COLUMN, 0);
  });

  test('given a 1000px viewport and the Board grouped by spec, when it is opened, then the band shows and the page does not scroll sideways', async ({ dashboard, page }) => {
    seed(dashboard.store, [{ ...ticket(1), parent: { number: 440, title: 'Spec 440', url: 'https://github.com/rameezk/forge/issues/440' } }]);
    await page.goto('/?group=spec');

    await expect(page.locator('[data-spec-band]')).toHaveCount(1);
    expect((await boardFit(page)).pageOverflow).toBe(0);
  });
});

const runRecord = (id: string): RunRecord => ({
  id,
  worker: 'builder',
  harness: 'pi',
  model: 'anthropic/claude-sonnet-5.5',
  reasoningEffort: null,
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
  counters: { toolCalls: 0, failedToolResults: 0, retries: 0, compactions: 0 },
});

const runningDispatch = (store: Store, number: number, runExists: boolean): void => {
  seed(store, [{ ...ticket(number), forgeReady: true }]);
  if (runExists) store.runs.insertRun(runRecord(`run-${number}`));
  const started = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), 100, null);
  if (!('started' in started)) throw new Error('dispatch refused');
};

const bottomRight = async (card: ReturnType<Page['locator']>) => {
  const box = (await card.boundingBox())!;
  return { x: box.width - 6, y: box.height - 6 };
};

test.describe('clicking a card', () => {
  test('given a Running card whose run exists, when its blank space is clicked, then the run page opens in the same tab', async ({ dashboard, page }) => {
    runningDispatch(dashboard.store, 7, true);
    await page.goto('/');
    const card = page.locator('[data-ticket="7"]');

    await card.click({ position: await bottomRight(card) });

    await expect(page).toHaveURL(/\/runs\/run-7$/);
    expect(page.context().pages()).toHaveLength(1);
  });

  test('given a Running card, when its #N link is clicked, then the GitHub issue opens in a new tab and the run page does not open', async ({ dashboard, page }) => {
    await page.context().route('https://github.com/**', (route) => route.fulfill({ body: 'github' }));
    runningDispatch(dashboard.store, 7, true);
    await page.goto('/');

    const popup = page.waitForEvent('popup');
    await page.locator('[data-ticket="7"]').getByRole('link', { name: '#7', exact: true }).click();

    expect((await popup).url()).toBe('https://github.com/rameezk/forge/issues/7');
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('given a card on a desktop screen, when it is hovered and later focused with the keyboard, then the cursor is a pointer, the hover state moves no layout and a focus ring shows', async ({ dashboard, page }) => {
    seed(dashboard.store, [ticket(8)]);
    await page.goto('/');
    const card = page.locator('[data-ticket="8"]');
    const link = card.locator('[data-card-link]');
    const look = () => card.evaluate((element) => ({ background: element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor, box: JSON.stringify(element.getBoundingClientRect()) }));
    const resting = await look();

    await card.hover({ position: await bottomRight(card) });

    expect(await link.evaluate((element) => element.ownerDocument.defaultView!.getComputedStyle(element).cursor)).toBe('pointer');
    const hovered = await look();
    expect(hovered.background).not.toBe(resting.background);
    expect(hovered.box).toBe(resting.box);

    await page.mouse.move(0, 0);
    for (let presses = 0; presses < 60 && !(await link.evaluate((element) => element === element.ownerDocument.activeElement)); presses += 1) await page.keyboard.press('Tab');
    const ring = await link.evaluate((element) => {
      const { outlineStyle, outlineWidth, boxShadow } = element.ownerDocument.defaultView!.getComputedStyle(element);
      return { outline: outlineStyle !== 'none' && parseFloat(outlineWidth) > 0, shadow: boxShadow !== 'none' };
    });
    expect(ring.outline || ring.shadow).toBe(true);
  });

  test('given a Running card linking to the issue because its run does not exist yet, when the run starts and a live update arrives, then the card links to the run', async ({ dashboard, page }) => {
    runningDispatch(dashboard.store, 7, false);
    await page.goto('/');
    const link = page.locator('[data-ticket="7"] [data-card-link]');
    await expect(link).toHaveAttribute('href', 'https://github.com/rameezk/forge/issues/7');
    await expect(link).toHaveAttribute('target', '_blank');

    dashboard.store.runs.insertRun(runRecord('run-7'));

    await expect(link).toHaveAttribute('href', '/runs/run-7');
    await expect(link).toHaveAccessibleName('Open run for #7');
    await expect(link).not.toHaveAttribute('target');
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

    test('given the Board at phone width, when a card is tapped away from its inner links, then its destination opens', async ({ dashboard, page }) => {
      runningDispatch(dashboard.store, 7, true);
      await page.goto('/');
      const card = page.locator('[data-ticket="7"]');

      await card.tap({ position: await bottomRight(card) });

      await expect(page).toHaveURL(/\/runs\/run-7$/);
    });
  });
});

const DIVIDER = { dark: 'rgb(97, 110, 136)', light: 'rgb(194, 202, 216)' };
const LINE = { dark: 'rgb(76, 86, 106)', light: 'rgb(216, 222, 233)' };

const leftBorders = (scope: ReturnType<Page['locator']>) =>
  scope.evaluateAll((elements) =>
    elements.map((element) => {
      const style = element.ownerDocument.defaultView!.getComputedStyle(element);
      return { left: element.getBoundingClientRect().left, border: { width: style.borderLeftWidth, style: style.borderLeftStyle, color: style.borderLeftColor } };
    }),
  );

test.describe('column dividers', () => {
  test.use({ viewport: { width: 1600, height: 800 } });

  for (const scheme of ['dark', 'light'] as const) {
    test(`given the Board in ${scheme} mode with a lane of cards, when it is opened, then every column header after the first carries a 1px left divider in the divider colour lined up with the card-row column below, and card borders keep the general border colour`, async ({ dashboard, page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      seed(dashboard.store, [ticket(1)]);
      await page.goto('/');
      await expect(page.locator('[data-column-header]')).toHaveCount(9);

      const headers = await leftBorders(page.locator('[data-column-header]'));
      const columns = await leftBorders(page.locator('[data-repository] [data-column]'));
      const cardBorder = await page.locator('[data-ticket]').evaluate((card) => card.ownerDocument.defaultView!.getComputedStyle(card).borderLeftColor);

      const divider = { width: '1px', style: 'solid', color: DIVIDER[scheme] };
      for (const row of [headers, columns]) {
        expect(row).toHaveLength(9);
        expect(row[0]!.border.width).toBe('0px');
        expect(row.slice(1).map(({ border }) => border)).toEqual(Array(8).fill(divider));
      }
      headers.forEach(({ left }, index) => expect(left).toBeCloseTo(columns[index]!.left, 0));
      expect(cardBorder).toBe(LINE[scheme]);
    });
  }

  test('given the Board grouped by Spec, when it is opened, then the repository header and each spec band heading span the full board width and carry no column dividers', async ({ dashboard, page }) => {
    seed(dashboard.store, [{ ...ticket(1), parent: spec(20) }, { ...ticket(2), parent: spec(10) }]);
    await page.goto('/?group=spec');
    await expect(page.locator('[data-spec-band]')).toHaveCount(2);

    const headers = await page.locator('[data-column-header]').evaluateAll((elements) => [elements[0]!.getBoundingClientRect().left, elements[elements.length - 1]!.getBoundingClientRect().right]);
    const rows = await page.locator('[data-lane-toggle], [data-band-head]').evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { left: box.left, right: box.right, borderLeft: element.ownerDocument.defaultView!.getComputedStyle(element).borderLeftWidth, dividers: element.querySelectorAll('[data-column]').length };
      }),
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.left).toBeLessThanOrEqual(headers[0]! + 2);
      expect(row.right).toBeGreaterThanOrEqual(headers[1]! - 2);
      expect(row.borderLeft).toBe('0px');
      expect(row.dividers).toBe(0);
    }
  });
});

test.describe('column dividers on a narrow screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('given a phone-width screen, when the Board is opened, then no stage section carries a left column divider', async ({ dashboard, page }) => {
    seed(dashboard.store, stagedTickets());
    await page.goto('/');

    const columns = await leftBorders(page.locator('[data-column]:visible'));
    expect(columns.map(({ border }) => border.width)).toEqual(['0px', '0px', '0px']);
  });
});

const openPullRequest = (store: Store, number: number): void => {
  const started = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), 100, null);
  if (!('started' in started)) throw new Error('dispatch refused');
  store.workloads.endDispatch(started.started, { state: 'done', pullRequest: { number: 100 + number, url: `https://github.com/rameezk/forge/pull/${100 + number}` } }, new Date().toISOString());
};

test.describe('the review limit on a phone-width screen', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test('given 4 open dispatch pull requests and 1 running dispatch against a limit of 5, when the Limit reached badge in the In review stage header is tapped, then the breakdown is shown and tapping elsewhere hides it', async ({ dashboard, page }) => {
    seed(dashboard.store, [1, 2, 3, 4, 5].map((number) => ({ ...ticket(number), forgeReady: true })));
    for (const number of [1, 2, 3, 4]) openPullRequest(dashboard.store, number);
    runningDispatch(dashboard.store, 5, true);
    dashboard.store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-09-21T10:00:00.000Z', closed: [], requests: [], tickets: [1, 2, 3, 4, 5].map(ticket) });
    await page.goto('/');

    const badge = page.locator('[data-stage-header] [data-review-limit]');
    const breakdown = page.locator('[data-review-breakdown]');
    await expect(badge).toHaveText('Limit reached');
    await expect(breakdown).toBeHidden();

    await badge.tap();

    await expect(breakdown).toBeVisible();
    await expect(breakdown).toHaveText('Forge keeps at most 5 pull requests open or on the way. Now: 4 open, 1 dispatch that will open one. New dispatches start again when you merge or close one.');
    const box = (await breakdown.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await expect(page.locator('[data-stage-header] [data-review-limit]', { hasText: 'Limit 5' })).toHaveCount(0);

    await page.mouse.click(5, 5);

    await expect(breakdown).toBeHidden();
  });
});

test.describe('the Running card status row', () => {
  test.use({ viewport: { width: 2400, height: 800 } });

  test('given a Running card for a running dispatch, when the Board is opened on a desktop screen, then the elapsed time shares a baseline with the status and kind pill text and the gaps between the three are equal', async ({ dashboard, page }) => {
    runningDispatch(dashboard.store, 7, false);
    dashboard.store.runs.insertRun({ ...runRecord('run-7'), startTime: new Date(Date.now() - 53_000).toISOString() });
    await page.goto('/');

    const elapsed = page.locator('[data-ticket="7"] [data-elapsed-since]');
    await expect(elapsed).not.toHaveText('');

    const row = await page.locator('[data-ticket="7"]').evaluate((card) => {
      const status = card.querySelector('[data-card-link] ~ p span.rounded-full')!;
      const time = card.querySelector('[data-elapsed-since]')!;
      const kind = card.querySelector('[data-workload-kind]')!;
      const [a, b, c] = [status, time, kind].map((element) => element.getBoundingClientRect());
      const bottoms = [status, time, kind].map((element) => {
        const range = card.ownerDocument.createRange();
        range.selectNodeContents(element);
        return Math.max(...[...range.getClientRects()].map((rect) => rect.bottom));
      });
      return { bottoms, gaps: [b!.left - a!.right, c!.left - b!.right] };
    });

    expect(Math.max(...row.bottoms) - Math.min(...row.bottoms)).toBeLessThan(0.5);
    expect(Math.abs(row.gaps[0]! - row.gaps[1]!)).toBeLessThan(0.5);
  });
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`an auto-merged ticket on a phone-width screen in ${colorScheme}`, () => {
    test.use({ viewport: { width: 390, height: 800 }, colorScheme });

    test('given a done ticket whose pull request auto-merged and another merged by a person, when the Board is opened, then only the first carries an auto-merged pill, inside its card and without sideways scrolling', async ({ dashboard, page }) => {
      const { store } = dashboard;
      const closedTicket = (number: number) => ({ ...ticket(number), closedAt: new Date().toISOString() });
      store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: new Date().toISOString(), closed: [closedTicket(1), closedTicket(2)], requests: [], tickets: [] });
      for (const [number, outcome] of [[1, 'auto-merged'], [2, 'merged']] as const) {
        const started = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), 100, null);
        if (!('started' in started)) throw new Error('dispatch refused');
        store.workloads.endDispatch(started.started, { state: 'done', pullRequest: { number: 100 + number, url: `https://github.com/rameezk/forge/pull/${100 + number}` } }, new Date().toISOString());
        store.workloads.recordPullRequest(started.started, { state: 'merged', settledAt: new Date().toISOString(), rework: 0 });
        store.workloads.recordWatchedPullRequests('forge', [1, 2].map((each) => ({ number: 100 + each, url: `https://github.com/rameezk/forge/pull/${100 + each}`, closes: [], newestFeedbackAt: null, mergeable: 'MERGEABLE' as const, headSha: `head-${each}`, draft: false, defaultSha: 'main0' })));
        store.grades.recordRiskGrade({ repository: 'forge', number: 100 + number, headSha: `head-${number}`, fingerprint: 'model:aaaa', model: 'model', probabilities: { trivial: 0.1, low: 0.7, moderate: 0.1, high: 0.1 }, score: 1, confidence: 0.9, level: 'low', uncertain: false, costUsd: 0.01, gradedAt: new Date().toISOString() });
        store.grades.settleRiskGrade({ repository: 'forge', number: 100 + number, headSha: `head-${number}` }, outcome, new Date().toISOString());
      }

      await page.goto('/');

      const pill = page.locator('[data-ticket]', { hasText: 'Ticket 1' }).locator('[data-auto-merged]');
      await expect(pill).toHaveText('auto-merged');
      await expect(page.locator('[data-ticket]', { hasText: 'Ticket 2' }).locator('[data-auto-merged]')).toHaveCount(0);
      expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      const inside = await pill.evaluate((element) => {
        const card = element.closest('[data-ticket]')!.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return box.left >= card.left && box.right <= card.right;
      });
      expect(inside).toBe(true);
    });
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`a held pull request on a phone-width screen in ${colorScheme}`, () => {
    test.use({ viewport: { width: 390, height: 800 }, colorScheme });

    test('given a ticket in review whose pull request is held and another whose is not, when the Board is opened, then only the first carries a held pill, inside its card and without sideways scrolling', async ({ dashboard, page }) => {
      const { store } = dashboard;
      seed(store, [{ ...ticket(1), forgeReady: true }, { ...ticket(2), forgeReady: true }]);
      for (const number of [1, 2]) {
        const started = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), 100, null);
        if (!('started' in started)) throw new Error('dispatch refused');
        store.workloads.endDispatch(started.started, { state: 'done', pullRequest: { number: 100 + number, url: `https://github.com/rameezk/forge/pull/${100 + number}` } }, new Date().toISOString());
      }
      store.autoMerge.recordHold('forge', 101, true);

      await page.goto('/');

      const pill = page.locator('[data-ticket]', { hasText: 'Ticket 1' }).locator('[data-hold]');
      await expect(pill).toHaveText('held');
      await expect(page.locator('[data-ticket]', { hasText: 'Ticket 2' }).locator('[data-hold]')).toHaveCount(0);
      expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      const inside = await pill.evaluate((element) => {
        const card = element.closest('[data-ticket]')!.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return box.left >= card.left && box.right <= card.right;
      });
      expect(inside).toBe(true);
    });
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`a sampled ticket on a phone-width screen in ${colorScheme}`, () => {
    test.use({ viewport: { width: 390, height: 800 }, colorScheme });

    test('given a ticket in review whose pull request is sampled and another whose is not, when the Board is opened, then only the first carries a sampled pill, inside its card and without sideways scrolling', async ({ dashboard, page }) => {
      const { store } = dashboard;
      store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: new Date().toISOString(), closed: [], requests: [], tickets: [ticket(1), ticket(2)] });
      for (const number of [1, 2]) {
        const started = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), 100, null);
        if (!('started' in started)) throw new Error('dispatch refused');
        store.workloads.endDispatch(started.started, { state: 'done', pullRequest: { number: 100 + number, url: `https://github.com/rameezk/forge/pull/${100 + number}` } }, new Date().toISOString());
      }
      store.workloads.recordWatchedPullRequests('forge', [1, 2].map((each) => ({ number: 100 + each, url: `https://github.com/rameezk/forge/pull/${100 + each}`, closes: [], newestFeedbackAt: null, mergeable: 'MERGEABLE' as const, headSha: `head-${each}`, draft: false, defaultSha: 'main0' })));
      for (const number of [1, 2]) {
        store.grades.recordRiskGrade({ repository: 'forge', number: 100 + number, headSha: `head-${number}`, fingerprint: 'model:aaaa', model: 'model', probabilities: { trivial: 0.1, low: 0.7, moderate: 0.1, high: 0.1 }, score: 1, confidence: 0.9, level: 'low', uncertain: false, costUsd: 0.01, gradedAt: new Date().toISOString() });
      }
      drawSample(store, 'forge', 101, () => true, new Date().toISOString());
      drawSample(store, 'forge', 102, () => false, new Date().toISOString());

      await page.goto('/');

      const pill = page.locator('[data-ticket]', { hasText: 'Ticket 1' }).locator('[data-sampled]');
      await expect(pill).toHaveText('sampled');
      await expect(page.locator('[data-ticket]', { hasText: 'Ticket 2' }).locator('[data-sampled]')).toHaveCount(0);
      expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      const inside = await pill.evaluate((element) => {
        const card = element.closest('[data-ticket]')!.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return box.left >= card.left && box.right <= card.right;
      });
      expect(inside).toBe(true);
    });
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`a candidate held back by several gates on a phone-width screen in ${colorScheme}`, () => {
    test.use({ viewport: { width: 390, height: 800 }, colorScheme });

    test('given a ticket in review whose pull request fails several gates and another that is graded moderate, when the Board is opened, then the first carries a pill per gate with its detail inside its card, the second none, and nothing scrolls sideways', async ({ dashboard, page }) => {
      const { store } = dashboard;
      store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: new Date().toISOString(), closed: [], requests: [], tickets: [ticket(1), ticket(2)] });
      for (const number of [1, 2]) {
        const started = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, new Date().toISOString(), 100, null);
        if (!('started' in started)) throw new Error('dispatch refused');
        store.workloads.endDispatch(started.started, { state: 'done', pullRequest: { number: 100 + number, url: `https://github.com/rameezk/forge/pull/${100 + number}` } }, new Date().toISOString());
      }
      store.workloads.recordWatchedPullRequests('forge', [1, 2].map((each) => ({ number: 100 + each, url: `https://github.com/rameezk/forge/pull/${100 + each}`, closes: [], newestFeedbackAt: null, mergeable: 'MERGEABLE' as const, headSha: `head-${each}`, draft: false, defaultSha: 'main0' })));
      for (const number of [1, 2]) {
        store.grades.recordRiskGrade({ repository: 'forge', number: 100 + number, headSha: `head-${number}`, fingerprint: 'model:aaaa', model: 'model', probabilities: { trivial: 0.1, low: 0.7, moderate: 0.1, high: 0.1 }, score: 1, confidence: 0.9, level: number === 1 ? 'low' : 'moderate', uncertain: false, costUsd: 0.01, gradedAt: new Date().toISOString() });
      }
      store.autoMerge.recordAutoMergeVerdict('forge', 101, 'head-1', {
        verdict: {
          kind: 'waits',
          gates: [
            { key: 'protected-path', detail: 'it touches the protected path `runtime/packages/runner/src/config.ts`' },
            { key: 'checks-failing', detail: 'required checks fail: `test`' },
            { key: 'not-seen', detail: 'Jev did not see the content of `package-lock.json`' },
            { key: 'size', detail: 'it changes 900 lines, over the cap of 400' },
          ],
        },
        conclusion: 'neutral',
        checkRunId: 1,
      });

      await page.goto('/');

      const card = page.locator('[data-ticket]', { hasText: 'Ticket 1' });
      await expect(card.locator('[data-gate]')).toHaveText(['protected path', 'checks failing', 'not seen by Jev', 'size']);
      await expect(card.locator('[data-gate="protected-path"]')).toHaveAttribute('title', /runtime\/packages\/runner\/src\/config\.ts/);
      await expect(page.locator('[data-ticket]', { hasText: 'Ticket 2' }).locator('[data-gate]')).toHaveCount(0);
      expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      const inside = await card.locator('[data-gate]').evaluateAll((elements) =>
        elements.every((element) => {
          const box = element.closest('[data-ticket]')!.getBoundingClientRect();
          const rect = element.getBoundingClientRect();
          return rect.left >= box.left && rect.right <= box.right;
        }),
      );
      expect(inside).toBe(true);
      await page.screenshot({ path: `test-results/board-gates-${colorScheme}.png`, fullPage: true });
    });
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`a paused auto-merge on a phone-width screen in ${colorScheme}`, () => {
    test.use({ viewport: { width: 390, height: 800 }, colorScheme });

    test('given a pause and a ticket in review whose pull request would have auto-merged, when the Board is opened, then its card carries a paused pill inside it, the band names the pause and nothing scrolls sideways', async ({ dashboard, page }) => {
      const { store } = dashboard;
      store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: new Date().toISOString(), closed: [], requests: [], tickets: [ticket(1)] });
      const started = store.workloads.startDispatch({ repository: 'forge', number: 1, url: 'https://github.com/rameezk/forge/issues/1' }, 'run-1', new Date().toISOString(), 100, null);
      if (!('started' in started)) throw new Error('dispatch refused');
      store.workloads.endDispatch(started.started, { state: 'done', pullRequest: { number: 101, url: 'https://github.com/rameezk/forge/pull/101' } }, new Date().toISOString());
      store.workloads.recordWatchedPullRequests('forge', [{ number: 101, url: 'https://github.com/rameezk/forge/pull/101', closes: [], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: 'head-1', draft: false, defaultSha: 'main0' }]);
      const grade = (number: number, headSha: string, gradedAt: string): void =>
        store.grades.recordRiskGrade({ repository: 'forge', number, headSha, fingerprint: 'model:aaaa', model: 'model', probabilities: { trivial: 0.1, low: 0.7, moderate: 0.1, high: 0.1 }, score: 1, confidence: 0.9, level: 'low', uncertain: false, costUsd: 0.01, gradedAt });
      for (let index = 0; index < 20; index += 1) {
        grade(900 + index, `old-${index}`, '2026-09-20T10:00:00.000Z');
        store.grades.settleRiskGrade({ repository: 'forge', number: 900 + index, headSha: `old-${index}` }, index < 3 ? 'closed' : 'merged', `2026-09-21T10:${String(index).padStart(2, '0')}:00.000Z`);
      }
      grade(101, 'head-1', new Date().toISOString());

      await page.goto('/');

      const pill = page.locator('[data-ticket]', { hasText: 'Ticket 1' }).locator('[data-paused]');
      await expect(pill).toHaveText('paused');
      await expect(page.locator('[data-auto-merge-paused]')).toContainText('Auto-merge is paused');
      expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      const inside = await pill.evaluate((element) => {
        const card = element.closest('[data-ticket]')!.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return box.left >= card.left && box.right <= card.right;
      });
      expect(inside).toBe(true);
      await page.screenshot({ path: `test-results/board-paused-${colorScheme}.png`, fullPage: true });
    });
  });
}

test('given blockers in other repositories, when the Board is opened on a desktop screen, then every blocker stays inside its card\'s padding', async ({ dashboard, page }) => {
  const elsewhere = (github: string, number: number) => ({ github, number, url: `https://github.com/${github}/issues/${number}` });
  seed(dashboard.store, [
    { ...ticket(1), blocked: true, blockedBy: [elsewhere('rameezk/forge', 1049), elsewhere('organisation/averyveryverylongrepositoryname', 1052)] },
  ]);

  await page.goto('/');

  const overflow = await page.locator('[data-ticket]:visible').evaluate((card) => {
    const view = globalThis as unknown as { getComputedStyle: (element: unknown) => { paddingRight: string } };
    const edge = card.getBoundingClientRect().right - parseFloat(view.getComputedStyle(card).paddingRight);
    return Math.max(...[...card.querySelectorAll('a:not([data-card-link])')].flatMap((link) => [...link.getClientRects()].map((rect) => rect.right - edge)));
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
});
