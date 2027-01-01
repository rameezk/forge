import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Store, type BoxSample } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { openingTag, slice, textOf } from './html.ts';

const GIB = 1024 ** 3;
const NOW = '2026-10-17T12:00:00.000Z';
const MINUTE = 60_000;

const minutesAgo = (minutes: number): string => new Date(Date.parse(NOW) - minutes * MINUTE).toISOString();

interface Figures {
  used?: number;
  limit?: number | null;
  box?: number;
  cpu?: number | null;
  space?: number;
  inodes?: number;
  nix?: number | null;
  cpus?: number | null;
}

const sample = (minutes: number, { used = 4.7, limit = 6.1, box = 9.2, cpu = 0.37, space = 0.42, inodes = 0.9, nix = 0, cpus = 4 }: Figures = {}): BoxSample => ({
  sampledAt: minutesAgo(minutes),
  workloadMemory: { usedBytes: Math.round(used * GIB), limitBytes: limit === null ? null : Math.round(limit * GIB) },
  memory: { usedBytes: Math.round(box * GIB), totalBytes: Math.round(15.6 * GIB) },
  cpuTotals: { busy: 0, total: 0 },
  cpu,
  nixMemoryBytes: nix === null ? null : Math.round(nix * GIB),
  killTotals: null,
  killedCommands: 0,
  killedBuilds: 0,
  cpus,
  disk: { space, inodes },
});

const dashboardOver = (t: TestContext, timeZone: string, samples: BoxSample[]) => {
  const store = Store.open(':memory:');
  t.after(() => store.close());
  for (const each of samples) store.box.recordSample(each);
  const app = appOver(store, undefined, { clock: () => new Date(NOW), timeZone });
  return async (address: string): Promise<string> => (await app.request(address)).text();
};

const boxTabIn = (t: TestContext, timeZone: string, ...samples: BoxSample[]): Promise<string> => dashboardOver(t, timeZone, samples)('/insights?tab=box');

const boxTab = (t: TestContext, ...samples: BoxSample[]): Promise<string> => boxTabIn(t, 'UTC', ...samples);

type Reading = 'cpu' | 'memory' | 'space' | 'inodes';

const tileOf = (page: string, reading: Reading): string => slice(page, new RegExp(`<section[^>]*\\sdata-reading="${reading}"[\\s\\S]*?</section>`));

const readingOf = (page: string, reading: Reading): string => textOf(tileOf(page, reading));

const lineOf = (page: string, reading: Reading): { points: number; runs: number } => {
  const path = / d="([^"]*)"/.exec(tileOf(page, reading))?.[1] ?? '';
  return { points: path.match(/[ML]/g)?.length ?? 0, runs: path.match(/M/g)?.length ?? 0 };
};

const meterOf = (page: string): string => openingTag(slice(page, /<div[^>]*\srole="meter"[\s\S]*?<\/div>/));

test('given samples from the last hour, when the Box tab is opened, then each of the four readings shows the latest value and that hour, with the whole box\'s memory and no filter', async (t) => {
  const page = await boxTab(
    t,
    sample(90, { used: 6, cpu: 1, space: 0.99, inodes: 0.99 }),
    sample(1, { used: 1, cpu: 0.1, space: 0.5, inodes: 0.95 }),
    sample(0),
  );

  assert.equal(readingOf(page, 'cpu'), 'CPU 37% Last hour: 10% to 37%');
  assert.equal(readingOf(page, 'memory'), 'Workload memory 4.7 of 6.1 GiB Whole box: 9.2 of 15.6 GiB Last hour: 1.0 to 4.7 GiB');
  assert.equal(readingOf(page, 'space'), 'Disk space 42% free Last hour: 42% to 50% free');
  assert.equal(readingOf(page, 'inodes'), 'Inodes 90% free Last hour: 90% to 95% free');
  for (const reading of ['cpu', 'memory', 'space', 'inodes'] as const) assert.deepEqual(lineOf(page, reading), { points: 2, runs: 1 }, reading);
  assert.match(meterOf(page), /aria-valuenow="4\.7"[^>]*aria-valuemax="6\.1"/);
  assert.match(slice(page, /<a[^>]*\sdata-tab="box"[\s\S]*?<\/a>/), /aria-current="page"[\s\S]*>Box</);
  assert.doesNotMatch(page, /data-filters|<select|<input/);
});

test('given minutes with no sample in the last hour, when the Box tab is opened, then the line breaks across them', async (t) => {
  const page = await boxTab(t, sample(40), sample(39), sample(1), sample(0));

  assert.deepEqual(lineOf(page, 'cpu'), { points: 4, runs: 2 });
});

test('given a sample with no CPU figure yet, when the Box tab is opened, then CPU shows none rather than zero', async (t) => {
  const page = await boxTab(t, sample(0, { cpu: null }));

  assert.equal(readingOf(page, 'cpu'), 'CPU No figure No samples in the last hour');
});

test('given no sample has been saved, when the Box tab is opened, then it says the box has not been sampled yet', async (t) => {
  const page = await boxTab(t);

  assert.match(textOf(page), /The box has not been sampled yet\./);
  assert.equal(meterOf(page), '');
  assert.doesNotMatch(page, /GiB/);
});

test('given workload memory has no shared limit, when the Box tab is opened, then it reads what is in use and draws no meter', async (t) => {
  const page = await boxTab(t, sample(0, { limit: null }));

  assert.match(readingOf(page, 'memory'), /^Workload memory 4\.7 GiB, no shared limit /);
  assert.equal(meterOf(page), '');
});

const levels: [number, RegExp, string][] = [
  [0.15, /text-fg/, 'Inodes 15% free'],
  [0.13, /text-warning/, 'Inodes 13% free Low: below 15% free'],
  [0.1, /text-warning/, 'Inodes 10% free Low: below 15% free'],
  [0.09, /text-error/, 'Inodes 9% free Very low: below 10% free'],
];

for (const [inodes, tone, reading] of levels) {
  test(`given ${inodes * 100}% of inodes free, when the Box tab is opened, then the reading reads "${reading}" in its colour`, async (t) => {
    const page = await boxTab(t, sample(0, { inodes }));

    assert.ok(readingOf(page, 'inodes').startsWith(`${reading} Last hour:`), readingOf(page, 'inodes'));
    assert.match(openingTag(slice(tileOf(page, 'inodes'), /<p[^>]*\sdata-value[\s\S]*?<\/p>/)), tone);
    assert.equal(readingOf(page, 'space').includes('below'), false);
  });
}

test('given the last sample is more than 5 minutes old, when the Box tab is opened, then every reading is marked as old and it says when the box was last sampled', async (t) => {
  const page = await boxTab(t, sample(6));

  assert.match(textOf(page), /These readings are old: the box was last sampled at 2026-10-17 11:54\./);
  for (const reading of ['cpu', 'memory', 'space', 'inodes'] as const) assert.match(readingOf(page, reading), / Old /, reading);
});

test('given the last sample is 5 minutes old, when the Box tab is opened, then no reading is marked as old', async (t) => {
  const page = await boxTab(t, sample(5));

  assert.doesNotMatch(textOf(page), /\bold\b/i);
});

test('given a figure that held all hour, when the Box tab is opened, then it is given once rather than as a range', async (t) => {
  const page = await boxTab(t, sample(1), sample(0));

  assert.equal(readingOf(page, 'cpu'), 'CPU 37% Last hour: 37%');
  assert.equal(readingOf(page, 'inodes'), 'Inodes 90% free Last hour: 90% free');
});

type Chart = 'cpu' | 'memory' | 'disk';

const chartOf = (page: string, chart: Chart): string => slice(page, new RegExp(`<figure[^>]*\\sdata-box-chart="${chart}"[\\s\\S]*?</figure>`));

const pathIn = (page: string, chart: Chart, series: string): string => new RegExp(`data-series="${series}"[^>]*?\\sd="([^"]*)"`).exec(chartOf(page, chart))?.[1] ?? '';

const heightsOf = (path: string, ceiling: number): number[] =>
  [...path.matchAll(/M[\d.]+ ([\d.]+)|V([\d.]+)/g)].map((match) => Number((((100 - Number(match[1] ?? match[2])) / 100) * ceiling).toFixed(1)));

const spanOf = (path: string): [number, number] => {
  const at = [...path.matchAll(/(?:M|H)([\d.]+)/g)].map((match) => Number(match[1]));
  return [Math.min(...at), Math.max(...at)];
};

const ticksOf = (page: string, chart: Chart): string[] => [...chartOf(page, chart).matchAll(/data-tick[^>]*>([^<]*)</g)].map((match) => match[1]!);

const steadily = (from: number, to: number, figures: Figures = {}): BoxSample[] => Array.from({ length: from - to + 1 }, (_, index) => sample(from - index, figures));

test('given samples older and newer than 24 hours, when the Box tab is opened, then CPU charts the CPUs busy over the last 24 hours in the display time zone', async (t) => {
  const page = await boxTabIn(t, 'Africa/Johannesburg', sample(25 * 60, { cpu: 1 }), sample(12 * 60, { cpu: 0.5 }), sample(0, { cpu: 0.25 }));

  assert.match(textOf(chartOf(page, 'cpu')), /^CPUs busy /);
  assert.deepEqual(heightsOf(pathIn(page, 'cpu', 'cpu'), 4), [2, 1]);
  assert.deepEqual(ticksOf(page, 'cpu'), ['15:00', '18:00', '21:00', '00:00', '03:00', '06:00', '09:00', '12:00']);
  assert.match(textOf(page), /Last 24 hours, 2026-10-16 14:00 to 2026-10-17 14:00 \(Africa\/Johannesburg\)/);
});

test('given one busy minute between quiet ones, when the Box tab is opened, then the CPU chart reaches that height and says it shows the worst value', async (t) => {
  const page = await boxTab(t, ...steadily(20, 11, { cpu: 0.25 }), sample(10, { cpu: 1 }), ...steadily(9, 0, { cpu: 0.25 }));

  assert.equal(Math.max(...heightsOf(pathIn(page, 'cpu', 'cpu'), 4)), 4);
  assert.match(textOf(page), /Each point shows the worst value in 5 minutes/);
});

const referenceOf = (page: string, reference: 'limit' | 'total', ceiling: number): number =>
  Number((((100 - Number(new RegExp(`data-reference="${reference}"[^>]*?\\sy1="([\\d.]+)"`).exec(chartOf(page, 'memory'))?.[1])) / 100) * ceiling).toFixed(1));

test('given one minute of high memory between quiet ones, when the Box tab is opened, then the memory stack is that minute\'s parts and the box line reaches the box\'s highest', async (t) => {
  const page = await boxTab(t, sample(10, { used: 2, nix: 1.5, box: 5 }), sample(9, { used: 5, nix: 1, box: 8 }), sample(8, { used: 3, nix: 2.5, box: 11 }), sample(7, { used: 2, nix: 0, box: 5 }));

  assert.deepEqual(heightsOf(pathIn(page, 'memory', 'workloads'), 15.6), [4, 0]);
  assert.deepEqual(heightsOf(pathIn(page, 'memory', 'nix'), 15.6), [5, 4]);
  assert.deepEqual(heightsOf(pathIn(page, 'memory', 'box'), 15.6), [11]);
  assert.match(textOf(page), /the highest CPU and the highest memory\. The memory stack is the sample with the highest total/);
});

test('given samples from the last 24 hours, when the Box tab is opened, then the memory chart shares CPU\'s time axis and tells workloads, Nix builds, the whole box and both limits apart', async (t) => {
  const page = await boxTab(t, sample(12 * 60), sample(0));

  assert.match(textOf(chartOf(page, 'memory')), /^Memory, GiB Workloads Nix builds Whole box Shared limit 6\.1 GiB Box total 15\.6 GiB /);
  assert.deepEqual([referenceOf(page, 'limit', 15.6), referenceOf(page, 'total', 15.6)], [6.1, 15.6]);
  assert.deepEqual(ticksOf(page, 'memory'), ticksOf(page, 'cpu'));
  assert.deepEqual(spanOf(pathIn(page, 'memory', 'box')), spanOf(pathIn(page, 'cpu', 'cpu')));
});

test('given samples saved before Nix builds were counted apart, when the Box tab is opened, then only the whole box is drawn for them', async (t) => {
  const page = await boxTab(t, sample(0, { nix: null }));

  assert.equal(pathIn(page, 'memory', 'workloads'), '');
  assert.equal(pathIn(page, 'memory', 'nix'), '');
  assert.notEqual(pathIn(page, 'memory', 'box'), '');
});

test('given an hour with no samples, when the Box tab is opened, then every chart breaks across it', async (t) => {
  const page = await boxTab(t, ...steadily(180, 121), ...steadily(60, 0));

  for (const [chart, series] of [['cpu', 'cpu'], ['memory', 'box'], ['memory', 'workloads'], ['memory', 'nix'], ['disk', 'space'], ['disk', 'inodes']] as const) {
    const runs = pathIn(page, chart, series).match(/M[^M]*/g) ?? [];
    assert.deepEqual(runs.map(spanOf), [[87.5, 91.67], [95.83, 100]], series);
  }
});

test('given a few minutes with no samples, when the Box tab is opened, then every chart breaks across just those minutes', async (t) => {
  const page = await boxTab(t, ...steadily(30, 9), ...steadily(5, 0));

  for (const [chart, series] of [['cpu', 'cpu'], ['memory', 'box'], ['memory', 'workloads'], ['memory', 'nix'], ['disk', 'space'], ['disk', 'inodes']] as const) {
    const runs = pathIn(page, chart, series).match(/M[^M]*/g) ?? [];
    assert.deepEqual(runs.map(spanOf), [[97.92, 99.44], [99.65, 100]], series);
  }
});

test('given a single sample between two gaps, when the Box tab is opened, then each line marks it with a dot', async (t) => {
  const page = await boxTab(t, ...steadily(30, 20), sample(10, { cpu: 1, box: 15.6 }), ...steadily(5, 0));

  for (const [chart, series] of [['cpu', 'cpu'], ['memory', 'box']] as const) {
    assert.match(chartOf(page, chart), new RegExp(`data-short="${series}" d="M99\\.31 0\\.00h0"[^>]*stroke-linecap="round"`), series);
  }
});

test('given two samples between two gaps, when the Box tab is opened, then the line marks their highest with a dot', async (t) => {
  const page = await boxTab(t, ...steadily(30, 20), sample(10, { cpu: 0.5 }), sample(9, { cpu: 1 }), ...steadily(5, 0));

  assert.match(chartOf(page, 'cpu'), /data-short="cpu" d="M99\.31 0\.00h0"/);
});

const rangeChips = (page: string): { label: string; href: string; chosen: boolean }[] =>
  [...page.matchAll(/<a href="([^"]*)"[^>]*data-range-preset="[^"]*"([^>]*)>([^<]*)<\/a>/g)].map(([, href, rest, label]) => ({ label: label!, href: href!.replaceAll('&amp;', '&'), chosen: rest!.includes('aria-current="true"') }));

const chosenIn = (page: string): string[] => rangeChips(page).filter(({ chosen }) => chosen).map(({ label }) => label);

const HOUR = 60;
const DAY = 24 * HOUR;

const ranges: [string, number, string, string][] = [
  ['1 h', HOUR, 'Last hour, 2026-10-17 11:00 to 2026-10-17 12:00', '1 minute'],
  ['6 h', 6 * HOUR, 'Last 6 hours, 2026-10-17 06:00 to 2026-10-17 12:00', '2 minutes'],
  ['24 h', DAY, 'Last 24 hours, 2026-10-16 12:00 to 2026-10-17 12:00', '5 minutes'],
  ['7 d', 7 * DAY, 'Last 7 days, 2026-10-10 12:00 to 2026-10-17 12:00', '30 minutes'],
  ['30 d', 30 * DAY, 'Last 30 days, 2026-09-17 12:00 to 2026-10-17 12:00', '2 hours'],
];

for (const [label, length, covered, point] of ranges) {
  test(`given samples older than every range, when ${label} is chosen, then the charts cover that long up to now, it is marked, its address opens it again and the readings still show now`, async (t) => {
    const open = dashboardOver(t, 'UTC', [sample(length * 1.5, { cpu: 1 }), sample(length / 2, { cpu: 0.5 }), sample(0, { cpu: 0.25 })]);
    const chips = rangeChips(await open('/insights?tab=box'));
    assert.deepEqual(chips.map((chip) => chip.label), ranges.map(([each]) => each));

    const page = await open(chips.find((chip) => chip.label === label)!.href);

    assert.deepEqual(chosenIn(page), [label]);
    assert.ok(textOf(page).includes(`${covered} (UTC). Each point shows the worst value in ${point}: `), textOf(page));
    for (const [chart, series] of [['cpu', 'cpu'], ['memory', 'box'], ['disk', 'space']] as const) {
      assert.deepEqual(spanOf(pathIn(page, chart, series))[0], 50, chart);
      assert.match(chartOf(page, chart), new RegExp(`aria-label="[^"]* over the ${covered.split(',')[0]!.toLowerCase()}: `));
    }
    assert.deepEqual(heightsOf(pathIn(page, 'cpu', 'cpu'), 4), [2, 1]);
    assert.match(readingOf(page, 'cpu'), /^CPU 25% Last hour: /);
    assert.deepEqual(chosenIn(await open(rangeChips(page).find((chip) => chip.chosen)!.href)), [label]);
  });
}

test('given no range or one the tab does not offer, when the Box tab is opened, then it shows 24 h', async (t) => {
  const open = dashboardOver(t, 'UTC', [sample(0)]);

  for (const address of ['/insights?tab=box', '/insights?tab=box&span=2y', '/insights?tab=box&range=7d']) assert.deepEqual(chosenIn(await open(address)), ['24 h'], address);
});

test('given one minute of high memory 20 days ago, when 30 d is chosen, then the memory chart still reaches that height, no wider than the 2 hours its point covers', async (t) => {
  const quiet = { used: 2, nix: 0.5, box: 5 };
  const around = 20 * DAY;
  const page = await dashboardOver(t, 'UTC', [...steadily(around + 180, around + 1, quiet), sample(around, { used: 6, nix: 1, box: 14 }), ...steadily(around - 1, around - 180, quiet), sample(0, quiet)])('/insights?tab=box&span=30d');

  assert.equal(Math.max(...heightsOf(pathIn(page, 'memory', 'box'), 15.6)), 14);
  assert.equal(Math.max(...heightsOf(pathIn(page, 'memory', 'nix'), 15.6)), 6);
  const points = pathIn(page, 'memory', 'box').match(/V[\d.]+H[\d.]+/g) ?? [];
  assert.ok(points.length >= 2 && points.length <= 4, String(points));
});

const axisLabels: [string, string[]][] = [
  ['1h', ['11:00', '11:15', '11:30', '11:45', '12:00']],
  ['6h', ['06:00', '07:00', '08:00', '09:00', '10:00', '11:00', '12:00']],
  ['24h', ['12:00', '15:00', '18:00', '21:00', '00:00', '03:00', '06:00', '09:00', '12:00']],
  ['7d', ['Oct 11', 'Oct 12', 'Oct 13', 'Oct 14', 'Oct 15', 'Oct 16', 'Oct 17']],
  ['30d', ['Sep 22', 'Sep 27', 'Oct 2', 'Oct 7', 'Oct 12', 'Oct 17']],
];

for (const [span, labels] of axisLabels) {
  test(`given the ${span} range, when the Box tab is opened, then every chart labels the time axis to suit it`, async (t) => {
    const page = await dashboardOver(t, 'UTC', [sample(0)])(`/insights?tab=box&span=${span}`);

    assert.deepEqual(ticksOf(page, 'cpu'), labels);
    assert.deepEqual(ticksOf(page, 'memory'), labels);
    assert.deepEqual(ticksOf(page, 'disk'), labels);
  });
}

test('given the 7d range in another time zone, when the Box tab is opened, then each day is labelled at its local midnight', async (t) => {
  const page = await dashboardOver(t, 'Africa/Johannesburg', [sample(0)])('/insights?tab=box&span=7d');

  const first = /<span[^>]*left: ([\d.]+)%[^>]*data-tick[^>]*>Oct 11</.exec(chartOf(page, 'cpu'))?.[1];
  assert.equal(first, (((Date.parse('2026-10-10T22:00:00Z') - (Date.parse(NOW) - 7 * DAY * MINUTE)) / (7 * DAY * MINUTE)) * 100).toFixed(2));
});

test('given the Box tab is on 1 h, when another Insights tab is opened, then it shows its own ranges and its usual default', async (t) => {
  const open = dashboardOver(t, 'UTC', [sample(0)]);
  const box = await open('/insights?tab=box&span=1h');

  for (const [tab, usual] of [['delivery', 'Any time'], ['cost', 'Automatic'], ['failures', 'Any time']] as const) {
    const address = new RegExp(`<a href="([^"]*)" data-tab="${tab}"`).exec(box)![1]!.replaceAll('&amp;', '&');
    const page = await open(address);

    assert.doesNotMatch(address, /span|1h/, tab);
    assert.deepEqual(chosenIn(page), [usual], tab);
    assert.doesNotMatch(page, /data-range-preset="1h"/, tab);
  }
});

const limitOf = (page: string, limit: 'early' | 'hold'): { at: number; name: string } => ({
  at: Number((100 - Number(new RegExp(`data-limit="${limit}"[^>]*?\\sy1="([\\d.]+)"`).exec(chartOf(page, 'disk'))?.[1])).toFixed(2)),
  name: textOf(slice(chartOf(page, 'disk'), new RegExp(`<span[^>]*\\sdata-limit-name="${limit}"[\\s\\S]*?</span>`))),
});

test('given samples from the last 24 hours, when the Box tab is opened, then a chart under memory shows space and inodes free on CPU\'s time axis, told apart by dashes, with named lines at 15% and 10%', async (t) => {
  const page = await boxTab(t, sample(12 * 60, { space: 0.5, inodes: 0.75 }), sample(0, { space: 0.25, inodes: 0.5 }));

  assert.match(textOf(chartOf(page, 'disk')), /^Disk free, % Space Inodes /);
  assert.ok(page.indexOf('data-box-chart="disk"') > page.indexOf('data-box-chart="memory"'));
  assert.deepEqual(heightsOf(pathIn(page, 'disk', 'space'), 100), [50, 25]);
  assert.deepEqual(heightsOf(pathIn(page, 'disk', 'inodes'), 100), [75, 50]);
  assert.deepEqual(ticksOf(page, 'disk'), ticksOf(page, 'cpu'));
  assert.deepEqual(spanOf(pathIn(page, 'disk', 'space')), spanOf(pathIn(page, 'cpu', 'cpu')));
  assert.doesNotMatch(openingTag(slice(chartOf(page, 'disk'), /<path data-series="space"[^>]*>/)), /stroke-dasharray/);
  assert.match(openingTag(slice(chartOf(page, 'disk'), /<path data-series="inodes"[^>]*>/)), /stroke-dasharray/);
  assert.deepEqual(limitOf(page, 'early'), { at: 15, name: '15% clean-up starts' });
  assert.deepEqual(limitOf(page, 'hold'), { at: 10, name: '10% new work stops' });
});

test('given one sample with very few inodes free among healthy ones, when the Box tab is opened, then the disk chart reaches that low point and says it shows the lowest share free', async (t) => {
  const page = await boxTab(t, ...steadily(20, 11), sample(10, { inodes: 0.03 }), ...steadily(9, 0));

  assert.equal(Math.min(...heightsOf(pathIn(page, 'disk', 'inodes'), 100)), 3);
  assert.match(textOf(page), /Free disk shows the lowest share\./);
  assert.match(chartOf(page, 'disk'), /inodes free at 3%/);
});

test('given a few samples between two gaps, when the Box tab is opened, then each disk line marks their lowest with a dot of its own shape', async (t) => {
  const page = await boxTab(t, ...steadily(30, 20), sample(11, { space: 0.4, inodes: 0.9 }), sample(10, { space: 0.2, inodes: 0.03 }), ...steadily(5, 0));

  assert.match(chartOf(page, 'disk'), /data-short="space" d="M99\.31 80\.00h0"[^>]*stroke-linecap="round"/);
  assert.match(chartOf(page, 'disk'), /data-short="inodes" d="M99\.31 97\.00h0"[^>]*stroke-linecap="square"/);
});

test('given no sample holds a disk reading, when the Box tab is opened, then the disk chart says it has no samples', async (t) => {
  const page = await boxTab(t, { ...sample(0), disk: null });

  assert.match(chartOf(page, 'disk'), /aria-label="Disk free, % over the last 24 hours: no samples"/);
});

const killed = (minutes: number, killedCommands: number, killedBuilds = 0): BoxSample => ({ ...sample(minutes), killedCommands, killedBuilds });

const killMarksOf = (page: string): { at: number; hover: string }[] =>
  [...chartOf(page, 'memory').matchAll(/<g data-kill>\s*<title>([^<]*)<\/title>\s*<path d="M([\d.]+) /g)].map(([, hover, at]) => ({ at: Number(at), hover: hover! }));

test('given a killed command and a killed Nix build in the last 24 hours, when the Box tab is opened, then the memory chart marks each where it was first seen and says which was killed and when', async (t) => {
  const page = await boxTabIn(t, 'Africa/Johannesburg', killed(12 * HOUR, 1), sample(12 * HOUR - 1), killed(6 * HOUR, 0, 1), sample(0));

  assert.deepEqual(killMarksOf(page), [
    { at: 50, hover: 'command killed, 2026-10-17 02:00' },
    { at: 75, hover: 'Nix build killed, 2026-10-17 08:00' },
  ]);
  assert.match(textOf(chartOf(page, 'memory')), / Box total 15\.6 GiB Killed /);
  assert.match(chartOf(page, 'memory'), /aria-label="[^"]*; command killed, 2026-10-17 02:00; Nix build killed, 2026-10-17 08:00"/);
  assert.doesNotMatch(chartOf(page, 'cpu'), /data-kill/);
});

test('given kills a minute apart, when the Box tab is opened, then one mark names each of them with its own time', async (t) => {
  const page = await boxTab(t, killed(9, 2), killed(8, 1, 3));

  assert.deepEqual(killMarksOf(page).map(({ hover }) => hover.split('\n')), [['command killed 2 times, 2026-10-17 11:51', 'command killed, 2026-10-17 11:52', 'Nix build killed 3 times, 2026-10-17 11:52']]);
});

test('given nothing was killed, when the Box tab is opened, then the memory chart has no mark and no key for one', async (t) => {
  const page = await boxTab(t, sample(1), sample(0));

  assert.deepEqual(killMarksOf(page), []);
  assert.doesNotMatch(textOf(chartOf(page, 'memory')), /Killed/);
});

test('given kills a few minutes apart, too close to point at separately, when the Box tab is opened, then they share one mark, and kills further apart keep their own', async (t) => {
  const page = await boxTab(t, killed(60, 1), killed(6, 1), killed(4, 0, 1), sample(0));

  assert.deepEqual(killMarksOf(page).map(({ hover }) => hover.split('\n')), [
    ['command killed, 2026-10-17 11:00'],
    ['command killed, 2026-10-17 11:54', 'Nix build killed, 2026-10-17 11:56'],
  ]);
});
