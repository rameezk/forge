import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '@forge/shared';
import type { AttentionView, DiskFree, RunRecord } from '@forge/shared';
import { createApp, FileTranscriptSource } from '../src/index.ts';
import { openingTag, textOf } from './html.ts';

const settledRun: RunRecord = {
  id: 'run-01',
  worker: 'refiner',
  harness: 'pi',
  model: 'anthropic/claude-opus-4',
  reasoningEffort: null,
  startTime: '2026-09-21T10:00:00.000Z',
  endTime: '2026-09-21T10:05:00.000Z',
  status: 'success',
  costStatus: 'billed',
  costUsd: 0,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  transcriptRef: null,
  sessionId: null,
  error: null,
  ticket: null,
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: null,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: null,
};

const PAGES = ['/', '/workloads', '/insights', '/runs/run-01', '/runs/run-01/transcript'];

const appOver = (t: TestContext, free: () => DiskFree) => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-low-disk-'));
  const store = Store.open(':memory:');
  store.runs.insertRun(settledRun);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return createApp({ store, transcripts: new FileTranscriptSource(dir), css: '', logo: '', idiomorph: '', client: '', disk: free });
};

const attentionOf = async (app: ReturnType<typeof appOver>): Promise<AttentionView> => (await app.request('/api/attention')).json() as Promise<AttentionView>;

for (const [scarce, free] of [['space', { space: 0.09, inodes: 0.5 }], ['inodes', { space: 0.5, inodes: 0.09 }]] as const) {
  test(`given less than 10% of the disk's ${scarce} is free, when the attention route is read, then it says new work is held because the disk is low`, async (t) => {
    const app = appOver(t, () => free);

    assert.deepEqual(await attentionOf(app), [{ kind: 'low-disk', repository: null, message: 'New work is held because the disk is low.', since: null, dashboard: '/#low-disk' }]);
  });
}

test('given 10% of both space and inodes is free, when the attention route is read, then no item is listed', async (t) => {
  const app = appOver(t, () => ({ space: 0.1, inodes: 0.1 }));

  assert.deepEqual(await attentionOf(app), []);
});

const bandOf = async (app: ReturnType<typeof appOver>, page: string): Promise<string | undefined> =>
  (await (await app.request(page)).text()).match(/<[^>]*\sdata-attention-band[^>]*>[\s\S]*?<\/section>/)?.[0];

test('given less than 10% of the disk is free, when any dashboard page is requested, then the band says new work is held because the disk is low', async (t) => {
  const app = appOver(t, () => ({ space: 0.09, inodes: 0.5 }));

  for (const page of PAGES) {
    const row = (await bandOf(app, page))?.match(/<p\s[^>]*data-low-disk[^>]*>[\s\S]*?<\/p>/)?.[0] ?? '';
    assert.equal(textOf(row), 'New work is held because the disk is low.', page);
    assert.match(openingTag(row), /\sid="low-disk"/, page);
  }
});

test('given 10% of the disk is free, when any dashboard page is requested, then there is no band', async (t) => {
  const app = appOver(t, () => ({ space: 0.1, inodes: 0.1 }));

  for (const page of PAGES) assert.equal(await bandOf(app, page), undefined, page);
});
