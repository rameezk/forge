import { expect, test } from './dashboard.ts';
import { runRecord } from '../fixtures.ts';
import type { Store } from '@forge/shared';
import type { Locator } from '@playwright/test';

const GIB = 1024 ** 3;
const MINUTE = 60_000;
const LIGHT_WARNING = 'rgb(138, 101, 18)';

const sampled = (store: Store, minutesAgo: number, cpu: number, inodes = 0.13, killed = { killedCommands: 0, killedBuilds: 0 }): void =>
  store.box.recordSample({
    sampledAt: new Date(Date.now() - minutesAgo * MINUTE).toISOString(),
    workloadMemory: { usedBytes: 4.7 * GIB, limitBytes: 6.1 * GIB },
    memory: { usedBytes: 9.2 * GIB, totalBytes: 15.6 * GIB },
    cpuTotals: { busy: 0, total: 0 },
    cpu,
    nixMemoryBytes: 0,
    killTotals: null,
    ...killed,
    cpus: 4,
    disk: { space: 0.42, inodes },
  });

const visibleTicksOf = (chart: Locator) =>
  chart.locator('[data-tick]').filter({ visible: true }).evaluateAll((elements) =>
    elements.map((element) => {
      const { left, right } = element.getBoundingClientRect();
      const card = element.closest('figure')!.getBoundingClientRect();
      return { left, right, size: parseFloat(element.ownerDocument.defaultView!.getComputedStyle(element).fontSize), inside: left >= card.left && right <= card.right };
    }),
  );

for (const width of [320, 390]) {
  test(`given old samples, when the Box tab is opened ${width}px wide, then the four readings sit two by two, marked as old, and nothing widens the page`, async ({ dashboard, page }) => {
    for (const minutesAgo of [30, 29, 28, 8, 7, 6]) sampled(dashboard.store, minutesAgo, minutesAgo / 40);
    await page.setViewportSize({ width, height: 800 });

    await page.goto('/insights?tab=box');

    const tiles = page.locator('[data-reading]');
    const boxes = await Promise.all((await tiles.all()).map(async (tile) => (await tile.boundingBox())!));
    expect(boxes).toHaveLength(4);
    const [cpu, memory, space, inodes] = boxes as [(typeof boxes)[0], (typeof boxes)[0], (typeof boxes)[0], (typeof boxes)[0]];
    expect(memory.y).toBe(cpu.y);
    expect(inodes.y).toBe(space.y);
    expect(space.y).toBeGreaterThan(cpu.y);
    expect(space.x).toBe(cpu.x);
    expect(inodes.x).toBe(memory.x);
    for (const tile of await tiles.all()) {
      await expect(tile.getByText('Old', { exact: true })).toBeVisible();
      await expect(tile.getByRole('img', { name: /over the last hour/ })).toBeVisible();
      expect(await tile.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    for (const part of ['[data-value]', 'svg']) {
      const tops = await tiles.locator(part).evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top));
      expect([tops[1], tops[3]], part).toEqual([tops[0], tops[2]]);
    }
    const track = (await page.getByRole('meter', { name: 'Workload memory' }).boundingBox())!;
    const fill = (await page.getByRole('meter').locator('div').boundingBox())!;
    expect(fill.width / track.width).toBeCloseTo(4.7 / 6.1, 1);
    await expect(page.getByRole('link', { name: 'Box' })).toBeInViewport({ ratio: 1 });
    expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('given 13% of inodes free, when the Box tab is opened on a wide window, then the four readings sit in one row and the inodes are amber', async ({ dashboard, page }) => {
  sampled(dashboard.store, 0, 0.37);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: 'light' });

  await page.goto('/insights?tab=box');

  const tops = await page.locator('[data-reading]').evaluateAll((tiles) => tiles.map((tile) => tile.getBoundingClientRect().top));
  expect(new Set(tops).size).toBe(1);
  await expect(page.locator('[data-reading="inodes"] [data-value]')).toHaveCSS('color', LIGHT_WARNING);
});

for (const width of [320, 390]) {
  test(`given a day of samples with an hour missing, when the Box tab is opened ${width}px wide, then the narrow charts keep readable hour labels and nothing widens the page`, async ({ dashboard, page }) => {
    for (let minutesAgo = 24 * 60 - 1; minutesAgo >= 0; minutesAgo -= 1) if (minutesAgo < 300 || minutesAgo >= 360) sampled(dashboard.store, minutesAgo, 0.4);
    await page.setViewportSize({ width, height: 800 });

    await page.goto('/insights?tab=box');

    for (const chart of await page.locator('[data-box-chart]').all()) {
      const plot = (await chart.getByRole('img').boundingBox())!;
      expect(plot.width).toBeGreaterThan(width / 2);
      const labels = await visibleTicksOf(chart);
      expect(labels.length).toBeGreaterThanOrEqual(3);
      expect(labels.length).toBeLessThanOrEqual(5);
      expect(labels.every(({ size, inside }) => size >= 11 && inside)).toBe(true);
      expect(labels.slice(1).every(({ left }, index) => left > labels[index]!.right)).toBe(true);
    }
    await expect(page.locator('[data-box-chart]')).toHaveCount(3);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

for (const width of [320, 390, 1280]) {
  test(`given a month of samples, when each range is chosen ${width}px wide, then it is marked, its axis labels stay readable and nothing widens the page`, async ({ dashboard, page }) => {
    for (let hoursAgo = 30 * 24 - 1; hoursAgo >= 0; hoursAgo -= 1) sampled(dashboard.store, hoursAgo * 60, 0.4);
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/insights?tab=box');
    const ranges = page.getByRole('navigation', { name: 'Range' });

    for (const [name, span] of [['1 h', '1h'], ['6 h', '6h'], ['24 h', '24h'], ['7 d', '7d'], ['30 d', '30d']] as const) {
      await ranges.getByRole('link', { name, exact: true }).click();

      await expect(page).toHaveURL(new RegExp(`span=${span}$`));
      await expect(ranges.locator('[aria-current="true"]')).toHaveText(name);
      const edges = await ranges.getByRole('link').evaluateAll((chips) => chips.map((chip) => chip.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
      expect(edges, span).toHaveLength(5);
      expect(edges.every(({ left, right }) => left >= 0 && right <= width), span).toBe(true);
      for (const chart of await page.locator('[data-box-chart]').all()) {
        const labels = await visibleTicksOf(chart);
        expect(labels.length, span).toBeGreaterThanOrEqual(2);
        expect(labels.every(({ inside }) => inside), span).toBe(true);
        expect(labels.slice(1).every(({ left }, index) => left > labels[index]!.right), span).toBe(true);
      }
      expect(await page.locator('html').evaluate((element) => element.scrollWidth), span).toBeLessThanOrEqual(width);
    }
  });
}

for (const width of [320, 390]) {
  test(`given a day of samples, when the Box tab is opened ${width}px wide, then the disk chart is narrow and the names of its two lines sit clear of each other between the lowest two gridlines`, async ({ dashboard, page }) => {
    for (let minutesAgo = 120; minutesAgo >= 0; minutesAgo -= 1) sampled(dashboard.store, minutesAgo, 0.4);
    await page.setViewportSize({ width, height: 800 });

    await page.goto('/insights?tab=box');

    const chart = page.locator('[data-box-chart="disk"]');
    const card = (await chart.boundingBox())!;
    const plot = (await chart.getByRole('img').boundingBox())!;
    expect(plot.width).toBeGreaterThan(width / 2);
    expect(plot.width).toBeLessThan(width);
    const early = (await chart.getByText('15% clean-up starts').boundingBox())!;
    const hold = (await chart.getByText('10% new work stops').boundingBox())!;
    const lineAt = (share: number): number => plot.y + plot.height * (1 - share);
    expect(early.y + early.height).toBeLessThanOrEqual(lineAt(0.15) + 0.5);
    expect(early.y).toBeGreaterThanOrEqual(lineAt(0.25));
    expect(hold.y).toBeGreaterThanOrEqual(lineAt(0.1) - 0.5);
    expect(hold.y + hold.height).toBeLessThanOrEqual(lineAt(0) + 0.5);
    for (const name of [early, hold]) expect(name.x + name.width).toBeLessThanOrEqual(card.x + card.width);
  });
}

const HOUR = 60 * MINUTE;

const ran = (store: Store, id: string, hoursAgo: number, hours: number, number: number): void =>
  store.runs.insertRun(
    runRecord({
      id,
      startTime: new Date(Date.now() - hoursAgo * HOUR).toISOString(),
      endTime: new Date(Date.now() - (hoursAgo - hours) * HOUR).toISOString(),
      ticket: { repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` },
    }),
  );

const overlapping = async (bars: Locator): Promise<number> => {
  const boxes = await Promise.all((await bars.all()).map(async (bar) => (await bar.boundingBox())!));
  return boxes.flatMap((a, index) => boxes.slice(index + 1).filter((b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5)).length;
};

const workloadsSeeded = (store: Store): void => {
  sampled(store, 0, 0.4);
  ran(store, 'long', 20, 8, 11);
  ran(store, 'beside', 19, 6, 12);
  ran(store, 'brief', 6, 0.02, 13);
  ran(store, 'next', 5.9, 0.02, 14);
  ran(store, 'latest', 0.03, 0.02, 15);
};

for (const width of [320, 390]) {
  test.describe(`on a ${width}px phone`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: true });

    test('given workloads in the last day, when a bar is tapped on the Box tab, then its run opens, and the bars have no names, stay apart and widen nothing', async ({ dashboard, page }) => {
      workloadsSeeded(dashboard.store);
      await page.goto('/insights?tab=box');
      const bars = page.locator('[data-bar]');

      await expect(bars).toHaveCount(5);
      expect(await overlapping(bars)).toBe(0);
      for (const bar of await bars.all()) {
        const { width: wide, height } = (await bar.boundingBox())!;
        expect(Math.min(wide, height)).toBeGreaterThanOrEqual(23.5);
        await expect(bar.locator('span')).toBeHidden();
      }
      expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);

      await page.locator('[data-bar="brief"]').tap();

      await expect(page).toHaveURL(/\/runs\/brief$/);
    });
  });
}

test('given workloads in the last day, when the Box tab is opened on a wide window, then the bars share the charts\' time axis, name themselves where there is room and stay apart', async ({ dashboard, page }) => {
  workloadsSeeded(dashboard.store);
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto('/insights?tab=box');

  const plot = (await page.locator('[data-box-chart="cpu"]').getByRole('img').boundingBox())!;
  const rows = (await page.locator('[data-box-rows]').boundingBox())!;
  expect([rows.x, rows.width]).toEqual([plot.x, plot.width]);
  await expect(page.locator('[data-bar="long"]').getByText('forge #11')).toBeVisible();
  await expect(page.locator('[data-bar="brief"] span')).toBeHidden();
  expect(await overlapping(page.locator('[data-bar]'))).toBe(0);
});

test('given short workloads that only just clear each other, when the Box tab is opened just wide enough for the narrower bars, then their bars still stay apart', async ({ dashboard, page }) => {
  sampled(dashboard.store, 0, 0.4);
  ran(dashboard.store, 'earlier', 3, 0.01, 11);
  ran(dashboard.store, 'later', 3 - 21.8 / 60, 0.01, 12);
  await page.setViewportSize({ width: 640, height: 800 });

  await page.goto('/insights?tab=box');

  const earlier = (await page.locator('[data-bar="earlier"]').boundingBox())!;
  const later = (await page.locator('[data-bar="later"]').boundingBox())!;
  expect(later.y > earlier.y || later.x >= earlier.x + earlier.width).toBe(true);
});

for (const width of [390, 1280]) {
  test(`given a killed command and a killed Nix build, when the Box tab is opened ${width}px wide, then pointing at either mark or just beside it finds which was killed`, async ({ dashboard, page }) => {
    for (let minutesAgo = 12 * 60; minutesAgo >= 0; minutesAgo -= 1) sampled(dashboard.store, minutesAgo, 0.4, 0.9, { killedCommands: minutesAgo === 480 ? 1 : 0, killedBuilds: minutesAgo === 0 ? 1 : 0 });
    await page.setViewportSize({ width, height: 800 });

    await page.goto('/insights?tab=box');

    const marks = page.locator('[data-box-chart="memory"] [data-kill]');
    await expect(marks).toHaveCount(2);
    await marks.first().scrollIntoViewIfNeeded();
    const pointedAt = await page.locator('[data-box-chart="memory"] svg').evaluate((plot) => {
      const { left, top, height } = plot.getBoundingClientRect();
      return [...plot.querySelectorAll('[data-kill] line:last-of-type')].map((line) => {
        const x = left + (Number(line.getAttribute('x1')) / 100) * plot.getBoundingClientRect().width;
        return plot.ownerDocument.elementFromPoint(x - 4, top + height / 2)?.closest('[data-kill]')?.querySelector('title')?.textContent?.replace(/,.*/, '');
      });
    });
    expect(pointedAt).toEqual(['command killed', 'Nix build killed']);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

const ranNamed = (store: Store, id: string, title: string, cpus: number): void => {
  const ticket = { repository: 'a-repository-with-a-very-long-name-to-wrap', number: 1204, url: 'https://github.com/rameezk/forge/issues/1204' };
  const startTime = new Date(Date.now() - 40 * MINUTE).toISOString();
  store.runs.insertRun(runRecord({ id, ticket, startTime, endTime: new Date(Date.now() - 10 * MINUTE).toISOString() }));
  store.workloads.startDispatch({ ...ticket, number: cpus }, id, startTime, 100, null, { title, spec: null });
  store.runs.recordFigures(id, { memoryBytes: cpus * GIB, cpuTimeUsec: cpus * 30 * 60_000_000, killedCommands: 12 });
};

for (const width of [320, 390, 1280]) {
  test(`given workloads with long names, when the Box tab is opened ${width}px wide, then the two lists sit ${width < 768 ? 'one under the other' : 'side by side'}, nothing widens the page and tapping an entry opens its run`, async ({ dashboard, page }) => {
    sampled(dashboard.store, 0, 0.4);
    ranNamed(dashboard.store, 'first', 'Carry-one-name-across-a-ticket-without-a-single-space-to-break-on-anywhere', 3);
    ranNamed(dashboard.store, 'second', 'A shorter title', 2);
    await page.setViewportSize({ width, height: 800 });

    await page.goto('/insights?tab=box');

    const lists = page.locator('[data-heaviest]');
    await expect(lists).toHaveCount(2);
    const [memory, cpu] = (await Promise.all((await lists.all()).map(async (list) => (await list.boundingBox())!))) as [{ x: number; y: number; width: number; height: number }, { x: number; y: number; width: number; height: number }];
    if (width < 768) {
      expect(cpu.x).toBe(memory.x);
      expect(cpu.y).toBeGreaterThanOrEqual(memory.y + memory.height);
    } else {
      expect(cpu.y).toBe(memory.y);
      expect(cpu.x).toBeGreaterThanOrEqual(memory.x + memory.width);
    }
    for (const list of await lists.all()) expect(await list.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);
    await lists.first().locator('[data-entry="second"] [data-share]').click({ force: true });
    await expect(page).toHaveURL(/\/runs\/second$/);
  });
}
