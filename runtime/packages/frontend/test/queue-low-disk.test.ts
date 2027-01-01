import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { DiskFree, QueueView } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { EVERY_WORKER, NOW, plainText, poll, ticket } from './queue-fixtures.ts';

const LOW: DiskFree = { space: 0.09, inodes: 0.5 };

const ENOUGH: DiskFree = { space: 0.1, inodes: 0.1 };

const seeded = (): Store => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2)]);
  store.workloads.startDispatch({ repository: 'forge', number: 4, url: ticket(4).url }, 'run-4', NOW.toISOString(), 10, null);
  return store;
};

const appWith = (store: Store, free: DiskFree) => appOver(store, undefined, { ...EVERY_WORKER, disk: () => free });

const listOf = async (app: ReturnType<typeof appWith>): Promise<string[]> => {
  const page = await (await app.request('/queue')).text();
  const list = page.match(/<ol data-queue[^>]*>[\s\S]*?<\/ol>/)?.[0] ?? '';
  return (list.match(/<li[^>]*\sdata-queue-(?:entry|low-disk)[^>]*>[\s\S]*?<\/li>/g) ?? []).map((row) =>
    row.includes('data-queue-low-disk') ? plainText(row) : plainText(row.match(/<span data-queue-position[^>]*>[\s\S]*?<\/span>/)![0]),
  );
};

test('given a low disk is holding new work, when the Queue page is opened, then a line above the first numbered entry says so and the entries keep their numbers', async () => {
  assert.deepEqual(await listOf(appWith(seeded(), LOW)), ['Now', 'New work is held because the disk is low', '1', '2']);
});

test('given enough free disk, when the Queue page is opened, then there is no low disk line', async () => {
  assert.deepEqual(await listOf(appWith(seeded(), ENOUGH)), ['Now', '1', '2']);
});

for (const [held, free, expected] of [['a low disk is holding new work', LOW, { reason: 'low-disk' }], ['there is enough free disk', ENOUGH, null]] as const) {
  test(`given ${held}, when the queue route is read, then it says whether new work is held and the entries keep their numbers`, async () => {
    const queue = (await (await appWith(seeded(), free).request('/api/queue')).json()) as QueueView;

    assert.deepEqual(queue.newWorkHeld, expected);
    assert.deepEqual(queue.entries.map(({ position, number }) => [position, number]), [[1, 1], [2, 2]]);
  });
}
