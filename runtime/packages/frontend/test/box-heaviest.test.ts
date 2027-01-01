import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Store, type RunRecord } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { slice, textOf } from './html.ts';

const GIB = 1024 ** 3;
const NOW = '2026-10-17T12:00:00.000Z';
const HOUR = 60;
const DAY = 24 * HOUR;

const minutesAgo = (minutes: number): string => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();

const dashboard = (t: TestContext, cpus: number | null = 4): Store => {
  const store = Store.open(':memory:');
  t.after(() => store.close());
  store.box.recordSample({
    sampledAt: minutesAgo(0),
    workloadMemory: { usedBytes: 2 * GIB, limitBytes: 8 * GIB },
    memory: { usedBytes: 9 * GIB, totalBytes: 16 * GIB },
    cpuTotals: { busy: 0, total: 0 },
    cpu: 0.5,
    nixMemoryBytes: 0,
    killTotals: null,
    killedCommands: 0,
    killedBuilds: 0,
    cpus,
    disk: { space: 0.5, inodes: 0.5 },
  });
  return store;
};

interface Ran {
  endedAgo?: number;
  minutes?: number;
  memory?: number;
  cpus?: number;
  killed?: number;
}

const ran = (store: Store, id: string, { endedAgo = 60, minutes = 10, memory = 1, cpus = 1, killed = 0 }: Ran = {}, overrides: Partial<RunRecord> = {}): void => {
  store.runs.insertRun(runRecord({ id, startTime: minutesAgo(endedAgo + minutes), endTime: minutesAgo(endedAgo), ...overrides }));
  store.runs.recordFigures(id, { memoryBytes: memory * GIB, cpuTimeUsec: cpus * minutes * 60_000_000, killedCommands: killed });
};

const opened = async (store: Store, address = '/insights?tab=box'): Promise<string> =>
  (await appOver(store, undefined, { clock: () => new Date(NOW), timeZone: 'UTC' }).request(address)).text();

type List = 'memory' | 'cpu';

const listOf = (page: string, list: List): string => slice(page, new RegExp(`<section[^>]*\\sdata-heaviest="${list}"[\\s\\S]*?</section>`));

const rankedIn = (page: string, list: List): string[] => [...listOf(page, list).matchAll(/<a[^>]*href="\/runs\/([^"]*)"[^>]*data-row-link/g)].map((match) => match[1]!);

const entryOf = (page: string, list: List, id: string): string => slice(listOf(page, list), new RegExp(`<li[^>]*\\sdata-entry="${id}"[\\s\\S]*?</li>`));

test('given 12 workloads with figures and one without in the last 30 days, and a heavier one that ended before then, when 30 d is chosen, then Most memory lists the 10 with the highest peaks, highest first, each linking to its run', async (t) => {
  const store = dashboard(t);
  for (const peak of [3, 11, 1, 7, 12, 5, 9, 2, 8, 4, 10, 6]) ran(store, `peak-${peak}`, { memory: peak / 4, endedAgo: peak * 2 * DAY });
  store.runs.insertRun(runRecord({ id: 'unmeasured', startTime: minutesAgo(70), endTime: minutesAgo(60) }));
  ran(store, 'older', { memory: 7, endedAgo: 31 * DAY });

  const page = await opened(store, '/insights?tab=box&span=30d');

  assert.deepEqual(rankedIn(page, 'memory'), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((peak) => `peak-${peak}`));
});

test('given a 4-hour workload that kept half a CPU busy and a 30-minute one that kept 3 busy, when the Box tab is opened, then the 30-minute one tops Most CPU although it used less CPU time', async (t) => {
  const store = dashboard(t);
  ran(store, 'long-light', { minutes: 4 * HOUR, cpus: 0.5 });
  ran(store, 'short-heavy', { minutes: 30, cpus: 3 });

  const page = await opened(store);

  assert.deepEqual(rankedIn(page, 'cpu'), ['short-heavy', 'long-light']);
});

test('given a workload that ended 3 days ago, when the range is changed from 7 d to 24 h, then it leaves both lists', async (t) => {
  const store = dashboard(t);
  ran(store, 'earlier', { endedAgo: 3 * DAY });

  const week = await opened(store, '/insights?tab=box&span=7d');
  const day = await opened(store, '/insights?tab=box&span=24h');

  assert.deepEqual([rankedIn(week, 'memory'), rankedIn(week, 'cpu')], [['earlier'], ['earlier']]);
  assert.deepEqual([rankedIn(day, 'memory'), rankedIn(day, 'cpu')], [[], []]);
});

const barOf = (entry: string): number => Number(/data-share[^>]*style="width: ([\d.]+)%"/.exec(entry)?.[1]);

test('given a workload with a killed command, when the Box tab is opened, then Most memory measures its peak against the shared limit and shows the kill', async (t) => {
  const store = dashboard(t);
  ran(store, 'killed', { memory: 6, killed: 2 });
  ran(store, 'calm', { memory: 2 });

  const page = await opened(store);

  assert.match(textOf(listOf(page, 'memory')), /^Most memory Peak, of the 8\.0 GiB shared limit /);
  assert.deepEqual([barOf(entryOf(page, 'memory', 'killed')), barOf(entryOf(page, 'memory', 'calm'))], [75, 25]);
  assert.match(textOf(entryOf(page, 'memory', 'killed')), /6\.0 GiB .*2 commands killed/);
  assert.doesNotMatch(textOf(entryOf(page, 'memory', 'calm')), /killed/);
});

test('given a workload that kept 3 CPUs busy for 30 minutes, when the Box tab is opened, then Most CPU measures it against the box\'s CPUs and shows its total CPU time', async (t) => {
  const store = dashboard(t);
  ran(store, 'busy', { minutes: 30, cpus: 3 });

  const page = await opened(store);

  assert.match(textOf(listOf(page, 'cpu')), /^Most CPU Average CPUs busy, of 4 /);
  assert.equal(barOf(entryOf(page, 'cpu', 'busy')), 75);
  assert.match(textOf(entryOf(page, 'cpu', 'busy')), /3\.00 CPUs .*1h 30m CPU time/);
});

test('given a dispatch, its diagnosis and a manual workload, when the Box tab is opened, then each entry is named by its ticket title or worker, with its ticket and kind', async (t) => {
  const store = dashboard(t);
  const ticket = { repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/issues/7' };
  ran(store, 'dispatched', { memory: 3 }, { ticket, worker: 'builder' });
  assert.ok('started' in store.workloads.startDispatch(ticket, 'dispatched', minutesAgo(70), 100, null, { title: 'Carry one name', spec: null }));
  ran(store, 'diagnosing', { memory: 2 }, { ticket, worker: 'diagnoser' });
  store.diagnoses.startDiagnosis('dispatched', 'diagnosing', minutesAgo(60));
  ran(store, 'by-hand', { memory: 1 }, { worker: 'refiner' });

  const page = await opened(store);

  assert.match(textOf(entryOf(page, 'memory', 'dispatched')), /^Carry one name 3\.0 GiB forge #7 dispatch$/);
  assert.match(textOf(entryOf(page, 'memory', 'diagnosing')), /^Carry one name 2\.0 GiB forge #7 diagnosis$/);
  assert.match(textOf(entryOf(page, 'memory', 'by-hand')), /^refiner 1\.0 GiB manual$/);
  assert.match(textOf(entryOf(page, 'cpu', 'by-hand')), /^refiner 1\.00 CPUs manual 10m 0s CPU time$/);
});

test('given a workload still running, when the Box tab is opened, then it is ranked by its average up to its last heartbeat', async (t) => {
  const store = dashboard(t);
  store.runs.insertRun(runRecord({ id: 'running', status: 'running', startTime: minutesAgo(11), endTime: null, aliveAt: minutesAgo(1) }));
  store.runs.recordFigures('running', { memoryBytes: GIB, cpuTimeUsec: 20 * 60_000_000, killedCommands: 0 });

  const page = await opened(store, '/insights?tab=box&span=1h');

  assert.match(textOf(entryOf(page, 'cpu', 'running')), /2\.00 CPUs .*20m 0s CPU time/);
});

test('given no workload with figures in the range, when the Box tab is opened, then each list says so', async (t) => {
  const page = await opened(dashboard(t));

  for (const list of ['memory', 'cpu'] as const) assert.match(textOf(listOf(page, list)), /No workload with figures ran in the last 24 hours\.$/, list);
});

test('given the box\'s CPU count is unknown and every workload averaged under one CPU, when the Box tab is opened, then Most CPU measures them against the highest', async (t) => {
  const store = dashboard(t, null);
  ran(store, 'higher', { cpus: 0.5 });
  ran(store, 'lower', { cpus: 0.25 });

  const page = await opened(store);

  assert.deepEqual([barOf(entryOf(page, 'cpu', 'higher')), barOf(entryOf(page, 'cpu', 'lower'))], [100, 50]);
});
