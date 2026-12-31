import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

const proc = (t: TestContext): string =>
  directoryWith(t, {
    stat: 'cpu  100 20 30 700 50 4 6 10 99 99\ncpu0 1 2 3 4 5 6 7 8 9 10\nbtime 1760000000\n',
    meminfo: 'MemTotal:       16000 kB\nMemFree:         1000 kB\nMemAvailable:   12000 kB\nCached:          9000 kB\n',
  });

const kernelWith = (t: TestContext, figures: Record<string, string>): string => directoryWith(t, figures, join('forge.slice', 'forge-workloads.slice'));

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
