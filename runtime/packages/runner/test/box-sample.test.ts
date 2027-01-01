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

const killsOf = (slice: number, nix: number, countedBy = 'first-boot') => ({ slice: { total: slice, countedBy }, nix: { total: nix, countedBy } });

const figures = (usedBytes: number, cpuTotals = { busy: 0, total: 0 }) => ({ workloadMemory: { usedBytes, limitBytes: 6000 }, memory: { usedBytes: 9000, totalBytes: 16_000 }, nixMemoryBytes: 300, cpus: 4, cpuTotals, killTotals: killsOf(0, 0) });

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

const killsSavedAfter = async (t: TestContext, ...readings: ReturnType<typeof killsOf>[]) => {
  const stateDir = stateDirOf(t);
  for (const [minute, kills] of readings.entries()) {
    await main({ FORGE_STATE_DIR: stateDir }, { reading: () => ({ ...figures(1), killTotals: kills }), now: () => new Date(Date.parse(NOW) + minute * 60_000).toISOString() });
  }
  return samplesIn(t, stateDir, 'killed_commands AS commands, killed_builds AS builds').map((row) => Object.values(row));
};

test('given a command and then a Nix build are killed, when the job runs after each, then each is saved once, by what was killed, on the sample that first saw it', async (t) => {
  assert.deepEqual(await killsSavedAfter(t, killsOf(0, 0), killsOf(1, 0), killsOf(1, 0), killsOf(2, 1), killsOf(2, 1)), [[0, 0], [1, 0], [0, 0], [0, 1], [0, 0]]);
});

test('given kills counted before the first sample, when the job first runs, then none is saved as new', async (t) => {
  assert.deepEqual(await killsSavedAfter(t, killsOf(3, 1), killsOf(3, 1)), [[0, 0], [0, 0]]);
});

test('given a restart sets the kernel\'s counts back to zero, when the job runs, then no kill is saved again, and one since the restart is saved even if the count is no higher than before', async (t) => {
  assert.deepEqual(await killsSavedAfter(t, killsOf(0, 0), killsOf(2, 1), killsOf(0, 0, 'second-boot')), [[0, 0], [1, 1], [0, 0]]);
  assert.deepEqual(await killsSavedAfter(t, killsOf(2, 1), killsOf(2, 1, 'second-boot')), [[0, 0], [1, 1]]);
});

test('given only the Nix daemon starts again, when the job runs, then the builds it killed before are saved neither again nor as commands', async (t) => {
  const restarted = { slice: { total: 2, countedBy: 'first-boot' }, nix: { total: 0, countedBy: 'restarted' } };

  assert.deepEqual(await killsSavedAfter(t, killsOf(0, 0), killsOf(2, 2), restarted), [[0, 0], [0, 2], [0, 0]]);
});
