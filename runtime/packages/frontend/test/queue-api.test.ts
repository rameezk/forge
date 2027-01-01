import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { QueueView, UnblockedTicket } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { EVERY_WORKER, grade, issueUrl, NOW, plainText, poll, pullUrl, ticket, waitsOn, watch } from './queue-fixtures.ts';

test('given nothing running or waiting, when the queue route is requested, then it answers with an empty queue', async () => {
  const res = await appOver(Store.open(':memory:'), undefined, { clock: () => NOW }).request('/api/queue');

  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()) as QueueView, { dashboard: '/queue', newWorkHeld: null, running: [], entries: [], reviewLimitAfter: null, held: [], blockers: [] });
});

const seedQueue = (): Store => {
  const store = Store.open(':memory:');
  poll(store, 'forge', [ticket(1), ticket(2), ticket(3), ticket(8, { forgeReady: false }), ticket(9, waitsOn(['forge', 1])), ticket(10, waitsOn(['forge', 9], ['forge', 8]))]);
  poll(store, 'dotfiles', [ticket(5)], ['GitHub Actions can approve pull requests']);
  grade(store, 'forge', 2, 'high', true);
  watch(store, 'forge', [{ number: 50, closes: [3], feedbackAt: '2026-09-29T11:00:00.000Z' }]);
  store.workloads.startDispatch({ repository: 'forge', number: 4, url: ticket(4).url }, 'run-4', NOW.toISOString(), 10, null);
  return store;
};

const HOLD_LINES = { 'branch-rules': "Its repository's default branch rules are not passing" };

const textIn = (fragment: string, pattern: RegExp): string => plainText(fragment.match(pattern)?.[0] ?? '');

const linksIn = (fragment: string): string[] => [...fragment.matchAll(/<a href="([^"]*)"/g)].map(([, href]) => href!);

const pageRows = (section: string) =>
  (section.match(/<li[^>]*\sdata-queue-(?:entry|review-limit)[\s\S]*?(?=<li[^>]*\sdata-queue-(?:entry|review-limit)|$)/g) ?? []).map((row) => {
    if (row.includes('data-queue-review-limit')) return 'review limit';
    const fold = row.match(/<details[^>]*\sdata-queue-fold[\s\S]*?<\/details>/)?.[0] ?? '';
    const own = row.split('<details')[0]!;
    return {
      position: textIn(own, /<span data-queue-position[^>]*>[\s\S]*?<\/span>/),
      url: linksIn(own)[0],
      reason: textIn(own, /<p data-queue-reason[^>]*>[\s\S]*?<\/p>/),
      holds: [...own.matchAll(/<p data-queue-hold[^>]*>[\s\S]*?<\/p>/g)].map(([hold]) => plainText(hold)),
      chain: linksIn(fold),
    };
  });

const chainUrls = (tickets: readonly UnblockedTicket[]): string[] => tickets.flatMap(({ url, unblocks }) => [url, ...chainUrls(unblocks)]);

const apiRows = ({ running, entries, reviewLimitAfter, held }: QueueView) => {
  const row = (position: string, { url, unblocks }: QueueView['running'][number], reason = '', holds: string[] = []) => ({
    position,
    url,
    reason,
    holds,
    chain: chainUrls(unblocks),
  });
  const numbered: (ReturnType<typeof row> | 'review limit')[] = entries.map((entry) => row(String(entry.position), entry, entry.reason));
  if (reviewLimitAfter !== null) numbered.splice(reviewLimitAfter, 0, 'review limit');
  return {
    main: [...running.map((work) => row('Now', work)), ...numbered],
    held: held.map((entry) => row('', entry, '', entry.holds.map((hold) => HOLD_LINES[hold.reason as keyof typeof HOLD_LINES]))),
  };
};

test('given running, numbered, held and blocked work and a review limit reached partway down, when the queue route and the Queue page are read, then they agree on the order, reasons, limit, holds, chains and blocker groups', async () => {
  const app = appOver(seedQueue(), undefined, { ...EVERY_WORKER, maxConcurrent: 5, maxOpenPullRequests: 2 });

  const queue = (await (await app.request('/api/queue')).json()) as QueueView;
  const page = await (await app.request('/queue')).text();

  assert.deepEqual(apiRows(queue), {
    main: pageRows(page.match(/<ol data-queue[\s\S]*?<\/ol>/)![0].replace(/<\/ol>$/, '')),
    held: pageRows(page.match(/<section[^>]*\sdata-queue-held[\s\S]*?<\/section>/)![0]),
  });
  assert.deepEqual(
    queue.entries.map(({ kind, repository, number, title }) => [kind, repository, number, title]),
    [
      ['revision', 'forge', 50, 'Ticket 3'],
      ['dispatch', 'forge', 1, 'Ticket 1'],
      ['dispatch', 'forge', 2, 'Ticket 2'],
      ['dispatch', 'forge', 3, 'Ticket 3'],
    ],
  );
  assert.equal(queue.running[0]?.kind, 'dispatch');
  assert.equal(queue.reviewLimitAfter, 2);
  assert.equal(queue.entries[0]?.url, pullUrl('forge', 50));
  assert.deepEqual(queue.entries[2]?.urgency, { level: 'high', confidence: 0.9, uncertain: true });
  assert.deepEqual(queue.entries[2]?.wait, { reason: 'review-limit', open: 2, maxOpenPullRequests: 2 });
  assert.deepEqual(queue.held.map(({ holds }) => holds), [[{ reason: 'branch-rules', failures: ['GitHub Actions can approve pull requests'] }]]);
  assert.deepEqual(chainUrls(queue.entries[1]!.unblocks), [ticket(9).url, ticket(10).url]);
  assert.deepEqual(
    queue.blockers.map((blocker) => [blocker.state, blocker.ticket?.url, chainUrls(blocker.unblocks)]),
    [['not-handed-off', issueUrl('forge', 8), [ticket(10).url]]],
  );
  assert.deepEqual(linksIn(page.match(/<section data-queue-blockers="not-handed-off"[\s\S]*?<\/section>/)![0].split('<details')[0]!), [issueUrl('forge', 8)]);
});

for (const [held, space, expected] of [['a low disk is holding new work', 0.09, { reason: 'low-disk' }], ['there is enough free disk', 0.1, null]] as const) {
  test(`given ${held}, when the queue route is read, then it says whether new work is held and the entries keep their numbers`, async () => {
    const store = Store.open(':memory:');
    poll(store, 'forge', [ticket(1), ticket(2)]);
    const app = appOver(store, undefined, { ...EVERY_WORKER, disk: () => ({ space, inodes: 0.5 }) });

    const queue = (await (await app.request('/api/queue')).json()) as QueueView;

    assert.deepEqual(queue.newWorkHeld, expected);
    assert.deepEqual(queue.entries.map(({ position, number }) => [position, number]), [[1, 1], [2, 2]]);
  });
}
