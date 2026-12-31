import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boxReadingOf } from '../src/box-reading.ts';

const kernelWith = (t: TestContext, figures: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), 'forge-cgroup-'));
  const slice = join(root, 'forge.slice', 'forge-workloads.slice');
  mkdirSync(slice, { recursive: true });
  for (const [name, content] of Object.entries(figures)) writeFileSync(join(slice, name), content);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

const stat = 'anon 3000\nfile 2500\nshmem 500\ninactive_anon 3500\nactive_anon 0\ninactive_file 1500\nactive_file 500\n';

test('given workloads holding memory and cached files, when the box is read, then the cached files the kernel can drop are left out', (t) => {
  const root = kernelWith(t, { 'memory.current': '6000\n', 'memory.max': '8000\n', 'memory.stat': stat });

  assert.deepEqual(boxReadingOf(root)(), { workloadMemory: { usedBytes: 4000, limitBytes: 8000 } });
});

test('given no shared limit, when the box is read, then the limit is none', (t) => {
  const root = kernelWith(t, { 'memory.current': '6000\n', 'memory.max': 'max\n', 'memory.stat': stat });

  assert.equal(boxReadingOf(root)().workloadMemory.limitBytes, null);
});
