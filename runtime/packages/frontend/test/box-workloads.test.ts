import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { openingTag, slice, textOf } from './html.ts';

const NOW = '2026-10-17T12:00:00.000Z';
const HOUR = 3_600_000;

const hoursAgo = (hours: number): string => new Date(Date.parse(NOW) - hours * HOUR).toISOString();

const ran = (store: Store, id: string, from: number, to: number | null, status: 'success' | 'error' | 'running' = to === null ? 'running' : 'success', ticket: number | null = null): void =>
  store.runs.insertRun(runRecord({
    id,
    startTime: hoursAgo(from),
    endTime: to === null ? null : hoursAgo(to),
    status,
    aliveAt: to === null ? NOW : null,
    ticket: ticket === null ? null : { repository: 'forge', number: ticket, url: `https://github.com/rameezk/forge/issues/${ticket}` },
  }));

const pullRequest = (number: number) => ({ repository: 'forge', number, url: `https://github.com/rameezk/forge/pull/${number}` });

const boxTab = async (t: TestContext, seed: (store: Store) => void, span = '24h'): Promise<string> => {
  const store = Store.open(':memory:');
  t.after(() => store.close());
  store.box.recordSample({
    sampledAt: NOW,
    workloadMemory: { usedBytes: 0, limitBytes: null },
    memory: null,
    cpuTotals: null,
    cpu: 0.5,
    nixMemoryBytes: 0,
    killTotals: null,
    killedCommands: 0,
    killedBuilds: 0,
    cpus: 4,
    disk: null,
  });
  seed(store);
  const app = appOver(store, undefined, { clock: () => new Date(NOW) });
  return (await app.request(`/insights?tab=box&span=${span}`)).text();
};

const workloadsOf = (page: string): string => slice(page, /<(?:figure|div)[^>]*\sdata-box-workloads[\s\S]*?<\/figure>/);

const barOf = (page: string, id: string): string => slice(workloadsOf(page), new RegExp(`<a[^>]*\\sdata-bar="${id}"[\\s\\S]*?</a>`));

const attribute = (element: string, name: string): string => new RegExp(`\\s${name}="([^"]*)"`).exec(openingTag(element))?.[1] ?? 'missing';

const placeOf = (bar: string): { left: number; width: number } => ({
  left: Number(/--left: ([\d.]+)%/.exec(bar)?.[1]),
  width: Number(/--width: ([\d.]+)%/.exec(bar)?.[1]),
});

test('given workloads of every kind in the last 24 hours, when the Box tab is opened, then each has a named bar at the time it ran that links to its run and shows its state', async (t) => {
  const page = await boxTab(t, (store) => {
    ran(store, 'dispatched', 18, 12, 'success', 7);
    const dispatch = store.workloads.startDispatch({ repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/issues/7' }, 'dispatched', hoursAgo(18), 10, null);
    assert.ok('started' in dispatch);
    store.workloads.endDispatch(dispatch.started, { state: 'failed', reason: 'check-failed', detail: 'build' }, hoursAgo(12));
    ran(store, 'revision', 12, 6);
    const revision = store.workloads.startRevision(pullRequest(8), [], 'revision', hoursAgo(12), 10);
    assert.ok('started' in revision);
    store.workloads.endRevision(revision.started, 'done', hoursAgo(6));
    ran(store, 'resolution', 6, null);
    assert.ok('started' in store.workloads.startConflictResolution(pullRequest(9), [], 'resolution', NOW, 10, { headSha: 'head', defaultSha: 'default' }));
    ran(store, 'diagnosis', 12, 6, 'error');
    store.diagnoses.startDiagnosis('dispatched', 'diagnosis', hoursAgo(12));
    ran(store, 'manual', 30, 18);
    ran(store, 'long-gone', 40, 30);
  });

  const shown = (id: string) => {
    const bar = barOf(page, id);
    return { href: attribute(bar, 'href'), state: attribute(bar, 'data-state'), name: textOf(bar), ...placeOf(bar) };
  };
  assert.deepEqual(shown('dispatched'), { href: '/runs/dispatched', state: 'failed', name: 'forge #7', left: 25, width: 25 });
  assert.deepEqual(shown('revision'), { href: '/runs/revision', state: 'done', name: 'forge PR #8 revision', left: 50, width: 25 });
  assert.deepEqual(shown('resolution'), { href: '/runs/resolution', state: 'running', name: 'forge PR #9 conflict resolution', left: 75, width: 25 });
  assert.deepEqual(shown('diagnosis'), { href: '/runs/diagnosis', state: 'failed', name: 'diagnosis', left: 50, width: 25 });
  assert.deepEqual(shown('manual'), { href: '/runs/manual', state: 'done', name: 'manual', left: 0, width: 25 });
  assert.equal(barOf(page, 'long-gone'), '');
  assert.ok(page.indexOf('data-box-workloads') > page.indexOf('data-box-chart="disk"'));
});

const laneOf = (bar: string, lane: 'lane' | 'narrow-lane'): number => Number(new RegExp(`--${lane}: (\\d+)`).exec(bar)?.[1]);

const overlapping = (page: string, ids: string[], lane: 'lane' | 'narrow-lane', narrowest: number): string[] => {
  const bars = ids.map((id) => {
    const bar = barOf(page, id);
    const { left, width } = placeOf(bar);
    const shown = Math.max(width, narrowest);
    const from = Math.min(left, 100 - shown);
    return { id, lane: laneOf(bar, lane), from, to: from + shown };
  });
  return bars.flatMap((a, index) => bars.slice(index + 1).filter((b) => a.lane === b.lane && a.from < b.to - 0.001 && b.from < a.to - 0.001).map((b) => `${a.id} over ${b.id}`));
};

test('given workloads running at the same time and some too short to see, when the Box tab is opened, then no two bars overlap and a freed lane is used again', async (t) => {
  const ids = ['first', 'second', 'third', 'later', 'short', 'shortly-after', 'just-started'];
  const page = await boxTab(t, (store) => {
    ran(store, 'first', 20, 14);
    ran(store, 'second', 19, 15);
    ran(store, 'third', 18, 16);
    ran(store, 'later', 10, 8);
    ran(store, 'short', 5, 4.99);
    ran(store, 'shortly-after', 4.9, 4.89);
    ran(store, 'just-started', 0.01, null);
  });

  assert.deepEqual(overlapping(page, ids, 'lane', 1.6), []);
  assert.deepEqual(overlapping(page, ids, 'narrow-lane', 12), []);
  assert.deepEqual(['first', 'second', 'third', 'later', 'just-started'].map((id) => laneOf(barOf(page, id), 'lane')), [0, 1, 2, 0, 0]);
  assert.match(workloadsOf(page), /--lanes: 3; --narrow-lanes: 3/);
});

const figuresOfHover = (page: string, id: string): string[] => attribute(barOf(page, id), 'title').split('\n');

test('given a workload with figures, when the Box tab is opened, then hovering its bar gives its state, times, peak memory, average CPUs busy, CPU time and killed commands', async (t) => {
  const page = await boxTab(t, (store) => {
    ran(store, 'measured', 3, 1);
    store.runs.recordFigures('measured', { memoryBytes: 1.5 * 1024 ** 3, cpuTimeUsec: 3_600_000_000, killedCommands: 2 });
  });

  assert.deepEqual(figuresOfHover(page, 'measured'), [
    'manual · done',
    '2026-10-17 09:00 to 2026-10-17 11:00',
    'Peak memory 1.5 GiB',
    'CPUs busy 0.50 average',
    'CPU time 1h 0m',
    'Killed commands 2',
  ]);
  assert.equal(attribute(barOf(page, 'measured'), 'aria-label'), 'manual, done');
});

test('given a workload recorded before its figures were saved, when its bar is hovered, then it says they were not recorded', async (t) => {
  const page = await boxTab(t, (store) => ran(store, 'older', 3, 1));

  assert.deepEqual(figuresOfHover(page, 'older').slice(2), ['Figures not recorded']);
});

const runningAt = (page: string, hours: number, spanHours: number, ceiling: number): number => {
  const path = /<path data-series="running" d="([^"]*)"/.exec(workloadsOf(page))?.[1] ?? '';
  const at = 100 - (hours / spanHours) * 100;
  const step = [...path.matchAll(/V([\d.]+)H([\d.]+)/g)].find(([, , until]) => Number(until) >= at);
  return ((100 - Number(step?.[1])) / 100) * ceiling;
};

for (const [span, spanHours] of [['7d', 7 * 24], ['30d', 30 * 24]] as const) {
  test(`given two workloads that ran at the same time 5 days ago, when ${span} is chosen, then the tab shows two running at that time and no bars`, async (t) => {
    const page = await boxTab(t, (store) => {
      ran(store, 'one', 121, 118);
      ran(store, 'other', 120, 119);
      ran(store, 'alone', 48, 40);
      ran(store, 'before', 24.4, 24.3);
      ran(store, 'after', 24.2, 24.1);
    }, span);

    assert.deepEqual([119.5, 100, 44, 24.25, 10].map((hours) => runningAt(page, hours, spanHours, 2)), [2, 0, 1, 1, 0]);
    assert.match(workloadsOf(page), /aria-label="Workloads running over the last \d+ days: at most 2 at once"/);
    assert.doesNotMatch(page, /data-bar=/);
    assert.match(textOf(page), /the most workloads running at once\./);
  });
}
