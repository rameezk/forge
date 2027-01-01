import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boxReadingOf, workloadReadingOf } from '../src/box-reading.ts';

const directoryWith = (t: TestContext, figures: Record<string, string>, under = ''): string => {
  const root = mkdtempSync(join(tmpdir(), 'forge-kernel-'));
  mkdirSync(join(root, under), { recursive: true });
  for (const [name, content] of Object.entries(figures)) writeFileSync(join(root, under, name), content);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

const bootedAs = (t: TestContext, bootId: string, figures: Record<string, string>): string => {
  const root = directoryWith(t, figures);
  mkdirSync(join(root, 'sys', 'kernel', 'random'), { recursive: true });
  writeFileSync(join(root, 'sys', 'kernel', 'random', 'boot_id'), `${bootId}\n`);
  return root;
};

const proc = (t: TestContext, bootId = 'first-boot'): string =>
  bootedAs(t, bootId, {
    stat: 'cpu  100 20 30 700 50 4 6 10 99 99\ncpu0 1 2 3 4 5 6 7 8 9 10\nbtime 1760000000\n',
    meminfo: 'MemTotal:       16000 kB\nMemFree:         1000 kB\nMemAvailable:   12000 kB\nCached:          9000 kB\n',
  });

const killed = (count: number): string => `low 0\nhigh 0\nmax 12\noom 3\noom_kill ${count}\noom_group_kill 0\n`;

const kernelWith = (t: TestContext, figures: Record<string, string>): string => directoryWith(t, { 'memory.events': killed(0), ...figures }, join('forge.slice', 'forge-workloads.slice'));

const stat = 'anon 3000\nfile 2500\nshmem 500\ninactive_anon 3500\nactive_anon 0\ninactive_file 1500\nactive_file 500\n';

test('given workloads holding memory and cached files, when the box is read, then the cached files the kernel can drop are left out', (t) => {
  const root = kernelWith(t, { 'memory.current': '6000\n', 'memory.max': '8000\n', 'memory.stat': stat });

  assert.deepEqual(boxReadingOf(root, proc(t))().workloadMemory, { usedBytes: 4000, limitBytes: 8000 });
});

test('given no shared limit, when the box is read, then the limit is none', (t) => {
  const root = kernelWith(t, { 'memory.current': '6000\n', 'memory.max': 'max\n', 'memory.stat': stat });

  assert.equal(boxReadingOf(root, proc(t))().workloadMemory.limitBytes, null);
});

test('given the kernel\'s totals for the whole box, when the box is read, then idle and waiting time are not busy and cached files do not count as memory in use', (t) => {
  const root = kernelWith(t, { 'memory.current': '6000\n', 'memory.max': 'max\n', 'memory.stat': stat });

  const { cpuTotals, memory } = boxReadingOf(root, proc(t))();

  assert.deepEqual(cpuTotals, { busy: 170, total: 920 });
  assert.deepEqual(memory, { usedBytes: 4000 * 1024, totalBytes: 16_000 * 1024 });
});

const shared = (t: TestContext): string => kernelWith(t, { 'memory.current': '6000\n', 'memory.max': '8000\n', 'memory.stat': stat });

test('given Nix builds holding part of the shared memory, when the box is read, then theirs is given apart, without the cached files the kernel can drop', (t) => {
  const root = shared(t);
  const daemon = join(root, 'forge.slice', 'forge-workloads.slice', 'nix-daemon.service');
  mkdirSync(daemon);
  writeFileSync(join(daemon, 'memory.current'), '2500\n');
  writeFileSync(join(daemon, 'memory.stat'), 'anon 1800\ninactive_file 600\nactive_file 100\n');
  writeFileSync(join(daemon, 'memory.events'), killed(0));

  const { workloadMemory, nixMemoryBytes } = boxReadingOf(root, proc(t))();

  assert.deepEqual({ total: workloadMemory.usedBytes, nixMemoryBytes }, { total: 4000, nixMemoryBytes: 1800 });
});

test('given the Nix daemon has not started, when the box is read, then Nix builds use no memory', (t) => {
  assert.equal(boxReadingOf(shared(t), proc(t))().nixMemoryBytes, 0);
});

test('given a box with two CPUs, when the box is read, then it counts them', (t) => {
  assert.equal(boxReadingOf(shared(t), bootedAs(t, 'first-boot', { stat: 'cpu  1 1 1 1 1 1 1 1\ncpu0 1 1 1 1 1 1 1 1\ncpu1 1 1 1 1 1 1 1 1\n', meminfo: 'MemTotal: 2 kB\nMemAvailable: 1 kB\n' }))().cpus, 2);
});

const daemonKilled = (root: string, count: number): void => {
  const daemon = join(root, 'forge.slice', 'forge-workloads.slice', 'nix-daemon.service');
  mkdirSync(daemon);
  writeFileSync(join(daemon, 'memory.current'), '0\n');
  writeFileSync(join(daemon, 'memory.stat'), '');
  writeFileSync(join(daemon, 'memory.events'), killed(count));
};

test('given the kernel has killed processes in the workload slice, some of them Nix builds, when the box is read, then it gives the total for the slice and for the Nix daemon', (t) => {
  const root = kernelWith(t, { 'memory.current': '6000\n', 'memory.max': '8000\n', 'memory.stat': stat, 'memory.events': killed(3) });
  daemonKilled(root, 1);

  const { kills } = boxReadingOf(root, proc(t))();

  assert.deepEqual({ slice: kills.slice.total, nix: kills.nix.total }, { slice: 3, nix: 1 });
});

test('given a Nix daemon that starts again or a box that boots again, when the box is read, then the totals are marked as counted afresh', (t) => {
  const root = shared(t);
  const procRoot = proc(t);
  const read = boxReadingOf(root, procRoot);
  daemonKilled(root, 1);
  const first = read().kills;

  assert.deepEqual(read().kills, first);
  const daemon = join(root, 'forge.slice', 'forge-workloads.slice', 'nix-daemon.service');
  renameSync(daemon, `${daemon}.stopped`);
  assert.deepEqual(read().kills.nix, { total: 0, countedBy: null });
  daemonKilled(root, 1);
  assert.notEqual(read().kills.nix.countedBy, first.nix.countedBy);
  assert.equal(read().kills.slice.countedBy, first.slice.countedBy);
  assert.notEqual(boxReadingOf(root, proc(t, 'second-boot'))().kills.slice.countedBy, first.slice.countedBy);
});

const unitOf = (t: TestContext, path: string): { cgroup: string; proc: string } => ({
  cgroup: directoryWith(t, {
    'memory.current': '6000\n',
    'memory.stat': stat,
    'cpu.stat': 'usage_usec 4500000\nuser_usec 4000000\nsystem_usec 500000\n',
    'memory.events': 'low 0\nhigh 0\nmax 12\noom 3\noom_kill 2\noom_group_kill 0\n',
  }, path),
  proc: directoryWith(t, { cgroup: `0::/${path}\n` }, 'self'),
});

test('given a workload running in its own unit, when its figures are read, then they are that unit\'s memory without droppable cache, its CPU time and the processes the kernel killed in it', (t) => {
  const { cgroup, proc } = unitOf(t, 'forge.slice/forge-workloads.slice/forge-runner@builder.service');

  assert.deepEqual(workloadReadingOf(cgroup, proc)(), { memoryBytes: 4000, cpuTimeUsec: 4_500_000, killedCommands: 2 });
});

test('given a process outside the workload slice, when its figures are read, then there are none rather than some other unit\'s', (t) => {
  const { cgroup, proc } = unitOf(t, 'user.slice/user-0.slice/session-1.scope');

  assert.equal(workloadReadingOf(cgroup, proc)(), null);
});
