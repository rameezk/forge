import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type BoxReading } from '@forge/shared';
import { main } from '../src/box-sample-main.ts';
import { diskWith } from './helpers.ts';

const NOW = '2026-10-17T12:00:00.000Z';
const DAY = 24 * 60 * 60 * 1000;

const daysBefore = (days: number): string => new Date(Date.parse(NOW) - days * DAY).toISOString();

const figures = (usedBytes: number, cpuTotals = { busy: 0, total: 0 }) => ({ workloadMemory: { usedBytes, limitBytes: 6000 }, memory: { usedBytes: 9000, totalBytes: 16_000 }, nixMemoryBytes: 300, cpus: 4, cpuTotals });

const holding = (usedBytes: number): BoxReading => () => figures(usedBytes);

const stateDirOf = (t: TestContext): string => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-box-'));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));
  return stateDir;
};

const sample = (stateDir: string, at: string, usedBytes: number): Promise<number> =>
  main({ FORGE_STATE_DIR: stateDir }, { reading: holding(usedBytes), now: () => at });

const samplesIn = (t: TestContext, stateDir: string, columns = 'sampled_at, workload_memory_bytes, workload_memory_limit_bytes') => {
  const store = Store.open(join(stateDir, 'forge.db'));
  t.after(() => store.close());
  return store.read(`SELECT ${columns} FROM box_samples ORDER BY sampled_at`).map((row) => ({ ...(row as object) }));
};

const row = (at: string, usedBytes: number) => ({ sampled_at: at, workload_memory_bytes: usedBytes, workload_memory_limit_bytes: 6000 });

test('given samples from 31 days ago and from yesterday, when the job runs, then a new sample is saved, the older one is gone and yesterday\'s remains', async (t) => {
  const stateDir = stateDirOf(t);
  await sample(stateDir, daysBefore(31), 1);
  await sample(stateDir, daysBefore(1), 2);

  assert.equal(await sample(stateDir, NOW, 4700), 0);

  assert.deepEqual(samplesIn(t, stateDir), [row(daysBefore(1), 2), row(NOW, 4700)]);
});

const cpuSharesAfter = async (t: TestContext, ...totals: { busy: number; total: number }[]) => {
  const stateDir = stateDirOf(t);
  for (const [minute, cpuTotals] of totals.entries()) {
    await main({ FORGE_STATE_DIR: stateDir }, { reading: () => figures(1, cpuTotals), now: () => new Date(Date.parse(NOW) + minute * 60_000).toISOString() });
  }
  return samplesIn(t, stateDir, 'cpu_busy_share AS share').map((row) => (row as { share: number | null }).share);
};

test('given the box was busy for only the first half of the minute between two samples, when the job takes the second, then it saves the average over that minute', async (t) => {
  assert.deepEqual(await cpuSharesAfter(t, { busy: 900, total: 1000 }, { busy: 13_900, total: 27_000 }), [null, 0.5]);
});

test('given the kernel totals started over between two samples, when the job takes the second, then it saves no CPU figure', async (t) => {
  assert.deepEqual(await cpuSharesAfter(t, { busy: 9000, total: 10_000 }, { busy: 100, total: 2000 }), [null, null]);
});

test('given whole-box memory in use and a disk with space and inodes free, when the job runs, then the sample holds them', async (t) => {
  const stateDir = stateDirOf(t);

  await main({ FORGE_STATE_DIR: stateDir }, { reading: holding(1), disk: diskWith(0.4, 0.13), now: () => NOW });

  assert.deepEqual(samplesIn(t, stateDir, 'box_memory_bytes, box_memory_total_bytes, disk_space_free, disk_inodes_free'), [
    { box_memory_bytes: 9000, box_memory_total_bytes: 16_000, disk_space_free: 0.4, disk_inodes_free: 0.13 },
  ]);
});

test('given Nix builds holding memory on a box with four CPUs, when the job runs, then the sample holds theirs apart from the shared total, and the count', async (t) => {
  const stateDir = stateDirOf(t);

  await sample(stateDir, NOW, 4700);

  assert.deepEqual(samplesIn(t, stateDir, 'workload_memory_bytes, nix_memory_bytes, cpu_count'), [{ workload_memory_bytes: 4700, nix_memory_bytes: 300, cpu_count: 4 }]);
});
