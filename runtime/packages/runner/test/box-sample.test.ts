import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type BoxReading } from '@forge/shared';
import { main } from '../src/box-sample-main.ts';

const NOW = '2026-10-17T12:00:00.000Z';
const DAY = 24 * 60 * 60 * 1000;

const daysBefore = (days: number): string => new Date(Date.parse(NOW) - days * DAY).toISOString();

const holding = (usedBytes: number): BoxReading => () => ({ workloadMemory: { usedBytes, limitBytes: 6000 } });

const stateDirOf = (t: TestContext): string => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-box-'));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));
  return stateDir;
};

const sample = (stateDir: string, at: string, usedBytes: number): Promise<number> =>
  main({ FORGE_STATE_DIR: stateDir }, { reading: holding(usedBytes), now: () => at });

const samplesIn = (t: TestContext, stateDir: string) => {
  const store = Store.open(join(stateDir, 'forge.db'));
  t.after(() => store.close());
  return store.read('SELECT sampled_at, workload_memory_bytes, workload_memory_limit_bytes FROM box_samples ORDER BY sampled_at').map((row) => ({ ...(row as object) }));
};

const row = (at: string, usedBytes: number) => ({ sampled_at: at, workload_memory_bytes: usedBytes, workload_memory_limit_bytes: 6000 });

test('given samples from 31 days ago and from yesterday, when the job runs, then a new sample is saved, the older one is gone and yesterday\'s remains', async (t) => {
  const stateDir = stateDirOf(t);
  await sample(stateDir, daysBefore(31), 1);
  await sample(stateDir, daysBefore(1), 2);

  assert.equal(await sample(stateDir, NOW, 4700), 0);

  assert.deepEqual(samplesIn(t, stateDir), [row(daysBefore(1), 2), row(NOW, 4700)]);
});
