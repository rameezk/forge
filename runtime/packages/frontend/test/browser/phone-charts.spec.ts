import { GLM, SONNET, seedStore, type Seed } from '../insights-seed.ts';
import type { Page } from '@playwright/test';
import { expect, test } from './dashboard.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const PHONE = { width: 375, height: 800 };
const DESKTOP = { width: 1280, height: 900 };

const daysAgo = (days: number): string => new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS - days * DAY_MS).toISOString();

const spread = (): Seed[] =>
  Array.from({ length: 60 }, (_, index) => ({
    id: `spend${index}`,
    fingerprint: SONNET,
    start: daysAgo(index * 6),
    seconds: 60,
    cost: 100 + index,
    toolCalls: 1,
    retries: 0,
    number: 100 + index,
    pullRequest: { state: index % 2 === 0 ? 'merged' : 'open', rework: 0 } as const,
  }));

const chartsOf = (page: Page, section: 'spend-chart' | 'typical-cost', layout: 'wide' | 'narrow') =>
  page.locator(`[data-${section}] svg[data-chart-layout="${layout}"]`);

const expectShown = async (page: Page, section: 'spend-chart' | 'typical-cost', shown: 'wide' | 'narrow', count: number) => {
  const hidden = shown === 'wide' ? 'narrow' : 'wide';
  await expect(chartsOf(page, section, shown).filter({ visible: true })).toHaveCount(count);
  await expect(chartsOf(page, section, hidden).filter({ visible: true })).toHaveCount(0);
};

test('given spend on the Cost tab, when it is opened at phone width and then at desktop width, then the narrow spend chart shows on the phone and the wide one on the desktop', async ({ dashboard, page }) => {
  seedStore(dashboard.store, spread());
  await page.setViewportSize(PHONE);
  await page.goto('/insights?tab=cost');

  await expectShown(page, 'spend-chart', 'narrow', 1);

  await page.setViewportSize(DESKTOP);
  await expectShown(page, 'spend-chart', 'wide', 1);
});

const labelsOf = (page: Page, section: 'spend-chart' | 'typical-cost', layout: 'wide' | 'narrow') =>
  chartsOf(page, section, layout).filter({ visible: true }).evaluateAll((charts) =>
    charts.map((chart) => {
      const bounds = chart.getBoundingClientRect();
      return [...chart.querySelectorAll('text, tspan')]
        .filter((element) => element.querySelector('tspan') === null)
        .map((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          const scale = element.closest('svg')!.getScreenCTM()!.a;
          return {
            text: element.textContent!,
            size: Math.round(parseFloat(element.ownerDocument.defaultView!.getComputedStyle(element).fontSize) * scale * 100) / 100,
            left,
            right,
            top,
            bottom,
            clipped: left < bounds.left || right > bounds.right || top < bounds.top || bottom > bounds.bottom,
          };
        });
    }),
  );

const overlapsIn = (labels: Awaited<ReturnType<typeof labelsOf>>[number]): string[] =>
  labels.flatMap((a, index) =>
    labels
      .slice(index + 1)
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => `${a.text} / ${b.text}`),
  );

const expectLegible = (charts: Awaited<ReturnType<typeof labelsOf>>, smallest: number, largest: number, at: string) => {
  for (const labels of charts) {
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.filter(({ size }) => size < smallest || size > largest), `label sizes ${at}`).toEqual([]);
    expect(labels.filter(({ clipped }) => clipped).map(({ text }) => text), `clipped ${at}`).toEqual([]);
    expect(overlapsIn(labels), `overlapping ${at}`).toEqual([]);
  }
};

const expectReadable = async (page: Page, section: 'spend-chart' | 'typical-cost') =>
  expectLegible(await labelsOf(page, section, 'narrow'), 11, Infinity, 'on the phone');

const overflowOf = (page: Page, selector: string): Promise<number[]> =>
  page.locator(selector).evaluateAll((elements) => elements.map((element) => element.scrollWidth - element.clientWidth));

for (const period of ['day', 'week', 'month']) {
  test(`given the Cost tab with ${period} columns, when it loads at phone width, then the narrow spend chart's labels are at least 11px without overlapping and nothing scrolls sideways`, async ({ dashboard, page }) => {
    seedStore(dashboard.store, spread());
    await page.setViewportSize(PHONE);
    await page.goto(`/insights?tab=cost&per=${period}`);

    await expectShown(page, 'spend-chart', 'narrow', 1);
    await expectReadable(page, 'spend-chart');
    expect(await overflowOf(page, 'html, [data-spend-chart]')).toEqual([0, 0]);
  });
}

const BUMPED = { ...SONNET, harnessVersion: '2.0.0' };

const stepped = (): Seed[] =>
  Array.from({ length: 48 }, (_, index) => {
    const age = index < 24 ? index : 30 + (index - 24) * 13;
    return {
      id: `typical${index}`,
      fingerprint: age < 8 ? BUMPED : age < 16 ? SONNET : GLM,
      repository: index % 3 === 0 ? 'site' : 'forge',
      start: daysAgo(age),
      seconds: 60,
      cost: age < 16 ? 100 + index : 900 + index,
      toolCalls: 1,
      retries: 0,
      number: 500 + index,
    };
  });

test('given two typical cost panels, when the Cost tab is opened at phone width and then at desktop width, then the narrow typical cost charts show on the phone and the wide ones on the desktop', async ({ dashboard, page }) => {
  seedStore(dashboard.store, stepped());
  await page.setViewportSize(PHONE);
  await page.goto('/insights?tab=cost');

  await expectShown(page, 'typical-cost', 'narrow', 2);

  await page.setViewportSize(DESKTOP);
  await expectShown(page, 'typical-cost', 'wide', 2);
});

for (const period of ['day', 'week', 'month']) {
  test(`given the Cost tab with ${period} columns, when it loads at phone width, then the narrow typical cost charts' axis and step labels are at least 11px without overlapping and nothing scrolls sideways`, async ({ dashboard, page }) => {
    seedStore(dashboard.store, stepped());
    await page.setViewportSize(PHONE);
    await page.goto(`/insights?tab=cost&per=${period}`);

    await expectShown(page, 'typical-cost', 'narrow', 2);
    await expectReadable(page, 'typical-cost');
    await expect(chartsOf(page, 'typical-cost', 'narrow').locator('tspan').first()).toBeVisible();
    expect(await overflowOf(page, 'html, [data-typical-cost]')).toEqual([0, 0]);
  });
}

const sizesOf = async (page: Page, layout: 'wide' | 'narrow'): Promise<number[]> => {
  const charts = await labelsOf(page, 'typical-cost', layout);
  return [...new Set(charts.flat().map(({ size }) => size))];
};

test('given the Cost tab, when its typical cost chart labels are measured at desktop width and at phone width, then the text is the same size in both', async ({ dashboard, page }) => {
  seedStore(dashboard.store, stepped());
  await page.setViewportSize(DESKTOP);
  await page.goto('/insights?tab=cost');
  await expectShown(page, 'typical-cost', 'wide', 2);
  const wide = await sizesOf(page, 'wide');

  await page.setViewportSize(PHONE);
  await expectShown(page, 'typical-cost', 'narrow', 2);

  expect(wide).toEqual([11]);
  expect(await sizesOf(page, 'narrow')).toEqual(wide);
});

test('given a newest step whose model name is wider than the chart, when the Cost tab is opened at phone width, then its label still fits and keeps the reasoning effort', async ({ dashboard, page }) => {
  const long = { ...SONNET, model: 'nvidia/llama-3.1-nemotron-ultra-253b-instruct-preview:free' };
  seedStore(dashboard.store, stepped().map((seed) => ({ ...seed, fingerprint: long })));
  await page.setViewportSize(PHONE);
  await page.goto('/insights?tab=cost');

  await expectShown(page, 'typical-cost', 'narrow', 2);
  await expectReadable(page, 'typical-cost');
  await expect(chartsOf(page, 'typical-cost', 'narrow').first().locator('tspan').first()).toHaveText(/^llama-3\.1-nemotron.*… · high$/);
});

const WINDOW_ENDS = [640, 767, 768, 1023, 1024, 1279, 1280, 1535, 1536, 1920];

const billedAndListPrice = (): Seed[] => spread().flatMap((seed) => [seed, { ...seed, id: `${seed.id}-list`, cost: 0, listPrice: seed.cost }]);

test('given the Cost tab with spend, when it is opened in each window range from 640px up, then one version of each spend panel shows, fills its card and nothing scrolls sideways', async ({ dashboard, page }) => {
  seedStore(dashboard.store, billedAndListPrice());
  await page.goto('/insights?tab=cost');

  for (const width of WINDOW_ENDS) {
    await page.setViewportSize({ width, height: 900 });
    for (const basis of ['billed', 'list-price']) {
      const shown = page.locator(`[data-spend-panel="${basis}"]`).filter({ visible: true });
      await expect(shown).toHaveCount(1);
      const unfilled = await shown.evaluate((chart) => {
        const card = chart.closest('[data-spend-chart]')!;
        const { paddingLeft, paddingRight } = card.ownerDocument.defaultView!.getComputedStyle(card);
        return card.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) - chart.getBoundingClientRect().width;
      });
      expect(Math.abs(unfilled), `unfilled card at ${width}px`).toBeLessThanOrEqual(1);
    }
    expect(await overflowOf(page, 'html, [data-spend-chart]'), `overflow at ${width}px`).toEqual([0, 0]);
  }
});

for (const period of ['day', 'week', 'month']) {
  test(`given the Cost tab with ${period} columns, when it is opened at both ends of each window range from 640px up, then the spend chart's labels are 10.5px to 15px without overlapping or being cut off`, async ({ dashboard, page }) => {
    seedStore(dashboard.store, billedAndListPrice());
    await page.goto(`/insights?tab=cost&per=${period}`);

    for (const width of WINDOW_ENDS) {
      await page.setViewportSize({ width, height: 900 });
      await expect(chartsOf(page, 'spend-chart', 'wide').filter({ visible: true })).toHaveCount(2);
      expectLegible(await labelsOf(page, 'spend-chart', 'wide'), 10.5, 15, `at ${width}px`);
    }
  });
}

const threePanels = (): Seed[] => [...stepped(), ...stepped().map((seed) => ({ ...seed, id: `${seed.id}-reviewer`, worker: 'reviewer', repository: 'forge', number: seed.number! + 100, cost: seed.cost / 2 }))];

const plotsOf = (page: Page) =>
  page.locator('[data-typical-cost]').evaluate((card) => {
    const { paddingLeft, paddingRight } = card.ownerDocument.defaultView!.getComputedStyle(card);
    const left = card.getBoundingClientRect().left + card.clientLeft + parseFloat(paddingLeft);
    const width = card.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    const plots = [...card.querySelectorAll('[data-typical-panel]')].map((panel) =>
      [...panel.querySelectorAll('svg')]
        .map((svg) => svg.getBoundingClientRect())
        .filter((bounds) => bounds.width > 0)
        .map((bounds) => ({ left: bounds.left - left, right: bounds.right - left, top: bounds.top })),
    );
    return { width, plots };
  });

const near = (actual: number, expected: number, what: string) => expect(Math.abs(actual - expected), `${what}: ${actual} against ${expected}`).toBeLessThanOrEqual(1);

test('given three typical cost panels, when the Cost tab is opened in each window range from 640px up, then one version of each shows, they are two across from 768px and one below it, each fills its share of the card', async ({ dashboard, page }) => {
  seedStore(dashboard.store, threePanels());
  await page.goto('/insights?tab=cost');

  for (const window of WINDOW_ENDS) {
    await page.setViewportSize({ width: window, height: 900 });
    const { width, plots } = await plotsOf(page);

    expect(plots.map((versions) => versions.length), `versions shown at ${window}px`).toEqual([1, 1, 1]);
    const [first, second, third] = plots.map(([plot]) => plot!) as [{ left: number; right: number; top: number }, { left: number; right: number; top: number }, { left: number; right: number; top: number }];
    near(first.left, 0, `first left at ${window}px`);
    near(second.right, width, `second right at ${window}px`);
    near(third.left, 0, `third left at ${window}px`);
    expect(third.top).toBeGreaterThan(second.top);
    if (window >= 768) {
      near(second.top, first.top, `row at ${window}px`);
      expect(second.left).toBeGreaterThan(first.right);
      near(first.right - first.left, second.right - second.left, `halves at ${window}px`);
      near(third.right, first.right, `third right at ${window}px`);
    } else {
      expect(second.top).toBeGreaterThan(first.top);
      near(first.right, width, `first right at ${window}px`);
      near(second.left, 0, `second left at ${window}px`);
      near(third.right, width, `third right at ${window}px`);
    }
    expect(await overflowOf(page, 'html, [data-typical-cost]'), `overflow at ${window}px`).toEqual([0, 0]);
  }
});

for (const period of ['day', 'week', 'month']) {
  test(`given several typical cost panels and ${period} columns, when the Cost tab is opened at both ends of each window range from 640px up, then their labels are 10.5px to 15px without overlapping or being cut off`, async ({ dashboard, page }) => {
    seedStore(dashboard.store, threePanels());
    await page.goto(`/insights?tab=cost&per=${period}`);

    for (const width of WINDOW_ENDS) {
      await page.setViewportSize({ width, height: 900 });
      await expectShown(page, 'typical-cost', 'wide', 3);
      expectLegible(await labelsOf(page, 'typical-cost', 'wide'), 10.5, 15, `at ${width}px`);
      expect(await overflowOf(page, 'html, [data-typical-cost]'), `overflow at ${width}px`).toEqual([0, 0]);
    }
  });
}

const LONE = '/insights?tab=cost&worker=reviewer';

test('given one typical cost panel, when the Cost tab is opened in each window range from 640px up, then its one shown chart fills the width inside the card', async ({ dashboard, page }) => {
  seedStore(dashboard.store, threePanels());
  await page.goto(LONE);

  for (const window of WINDOW_ENDS) {
    await page.setViewportSize({ width: window, height: 900 });
    const { width, plots } = await plotsOf(page);

    expect(plots.map((versions) => versions.length), `versions shown at ${window}px`).toEqual([1]);
    near(plots[0]![0]!.left, 0, `left at ${window}px`);
    near(plots[0]![0]!.right, width, `right at ${window}px`);
    expect(await overflowOf(page, 'html, [data-typical-cost]'), `overflow at ${window}px`).toEqual([0, 0]);
  }
});

for (const period of ['day', 'week', 'month']) {
  test(`given one typical cost panel and ${period} columns, when the Cost tab is opened at both ends of each window range from 640px up, then its labels are 10.5px to 15px without overlapping or being cut off`, async ({ dashboard, page }) => {
    seedStore(dashboard.store, threePanels());
    await page.goto(`${LONE}&per=${period}`);

    for (const width of WINDOW_ENDS) {
      await page.setViewportSize({ width, height: 900 });
      await expectShown(page, 'typical-cost', 'wide', 1);
      expectLegible(await labelsOf(page, 'typical-cost', 'wide'), 10.5, 15, `at ${width}px`);
      expect(await overflowOf(page, 'html, [data-typical-cost]'), `overflow at ${width}px`).toEqual([0, 0]);
    }
  });
}
