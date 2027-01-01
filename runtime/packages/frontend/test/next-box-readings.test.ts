import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store, type BoxSample } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';

const GIB = 1024 ** 3;

const sample = (fields: Partial<BoxSample> = {}): BoxSample => ({
  sampledAt: '2026-09-29T09:00:00.000Z',
  workloadMemory: { usedBytes: 3.2 * GIB, limitBytes: 6.1 * GIB },
  memory: null,
  cpuTotals: null,
  cpu: 0.66,
  nixMemoryBytes: null,
  killTotals: null,
  killedCommands: 0,
  killedBuilds: 0,
  cpus: null,
  disk: { space: 0.31, inodes: 0.9 },
  ...fields,
});

const nextOver = async (t: TestContext, ...samples: BoxSample[]): Promise<string> => {
  const store = Store.open(':memory:');
  t.after(() => store.close());
  for (const each of samples) store.box.recordSample(each);
  return (await appOver(store).request('/next')).text();
};

const readingsOf = (page: string): string => /<a\s[^>]*\bdata-box-readings\b[\s\S]*?<\/a>/.exec(page)?.[0] ?? '';

const readingsIn = (page: string): [string, string, string][] =>
  [...readingsOf(page).matchAll(/<span data-reading="([^"]*)" data-level="([^"]*)"[^>]*>([\s\S]*?)<\/span>\s*(?=<span data-reading|<\/a>)/g)].map((match) => [match[1]!, match[2]!, textOf(match[3]!)]);

test('given samples with 13% of inodes free, when /next is requested, then it shows the latest four readings with inodes as low, linking to the Box view', async (t) => {
  const page = await nextOver(t, sample({ sampledAt: '2026-09-29T08:59:00.000Z', cpu: 0.1 }), sample({ disk: { space: 0.31, inodes: 0.13 } }));

  assert.deepEqual(readingsIn(page), [
    ['cpu', 'ok', 'CPU 66%'],
    ['memory', 'ok', 'Memory 3.2/6.1 GiB'],
    ['space', 'ok', 'Disk 31% free'],
    ['inodes', 'low', 'Inodes 13% free'],
  ]);
  assert.match(readingsOf(page), /^<a\s[^>]*href="\/insights\?tab=box"/);
  assert.match(readingsOf(page), /aria-label="Low"/);
});

test('given disk space low and inodes very low, when /next is requested, then their marks differ in name and in shape', async (t) => {
  const page = await nextOver(t, sample({ disk: { space: 0.12, inodes: 0.05 } }));

  const marks = [...readingsOf(page).matchAll(/<svg[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/svg>/g)];
  assert.deepEqual(marks.map((mark) => mark[1]), ['Low', 'Very low']);
  assert.notEqual(marks[0]![2], marks[1]![2]);
});

test('given a store with no samples, when /next is requested, then it shows no readings', async (t) => {
  const page = await nextOver(t);

  assert.equal(readingsOf(page), '');
  assert.doesNotMatch(page, /data-reading=/);
});

test('given a client streaming events for /next, when a new sample is recorded with the same figures, then the stream signals a change', async (t) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-next-box-'));
  const writer = Store.open(join(stateDir, 'forge.db'));
  const served = Store.open(join(stateDir, 'forge.db'));
  t.after(() => {
    writer.close();
    served.close();
    rmSync(stateDir, { recursive: true, force: true });
  });
  writer.box.recordSample(sample());
  const app = appOver(served, stateDir, { checkIntervalMs: 5 });
  const loaded = await (await app.request('/next')).text();
  const version = /<span id="live"[^>]* data-version="([^"]*)"/.exec(loaded)![1]!.replaceAll('&quot;', '"');
  const response = await app.request(`/events?page=%2Fnext&version=${encodeURIComponent(version)}`);
  const reader = response.body!.getReader();
  t.after(() => reader.cancel());

  writer.box.recordSample(sample({ sampledAt: '2026-09-29T09:01:00.000Z' }));

  const signal = await Promise.race([reader.read().then(({ value }) => new TextDecoder().decode(value)), sleep(2000, 'quiet', { ref: false })]);
  assert.match(signal, /^event: change\ndata: \/next\n/);
});
