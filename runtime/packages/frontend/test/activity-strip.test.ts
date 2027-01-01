import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Store } from '@forge/shared';
import type { Ticket } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';

const url = (number: number): string => `https://github.com/rameezk/forge/issues/${number}`;

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: url(number),
  parent: null,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: false,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...overrides,
});

const seeded = (tickets: Ticket[], requests: number[] = []): Store => {
  const store = Store.open(':memory:');
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-11-01T10:00:00.000Z', tickets, closed: [], requests: requests.map((number) => ({ number, title: `Request ${number}`, url: url(number), createdAt: '2026-09-28T10:00:00.000Z' })) });
  return store;
};

const stripOf = async (store: Store): Promise<string> => {
  const body = await (await appOver(store).request('/next')).text();
  return body.match(/<section[^>]*\sdata-activity-strip[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
};

const countsIn = (strip: string): [string, string, string][] =>
  [...strip.matchAll(/<a\s[^>]*\bhref="([^"]*)"[^>]*\baria-label="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((match) => [match[1]!, match[2]!, /data-icon="([^"]*)"/.exec(match[3]!)?.[1] ?? '']);

test('given requests, a queued ticket and a failed ticket, when /next is requested, then the activity strip shows the three counts, each with its icon and linking to its part of the Overview', async () => {
  const store = seeded([ticket(2, { forgeReady: true }), ticket(3, { forgeReady: true })], [4, 5]);
  const start = store.workloads.startDispatch({ repository: 'forge', number: 3, url: url(3) }, 'run-3', '2026-11-01T10:00:00.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'failed', reason: 'errored', detail: null }, '2026-11-01T10:30:00.000Z');

  const strip = await stripOf(store);

  assert.deepEqual(countsIn(strip), [
    ['/next#needs-you', '3 need you', 'person'],
    ['/next#with-forge', '1 with forge', 'anvil'],
    ['/next#failed', '1 failed', 'cross'],
  ]);
  assert.match(textOf(strip), /^3 need you 1 with forge 1 failed Running /);
});

test('given one thing needing a person, when /next is requested, then the strip says it needs them', async () => {
  assert.equal(countsIn(await stripOf(seeded([], [4])))[0]![1], '1 needs you');
});

test("given the anvil beside what is with forge, then it is the forge logo's anvil without its sparks and legs", async () => {
  const logo = readFileSync(new URL('../assets/logo.svg', import.meta.url), 'utf8');
  const anvil = (await stripOf(seeded([]))).match(/<svg[^>]*data-icon="anvil"[\s\S]*?<\/svg>/)?.[0] ?? '';

  const shapes = (svg: string, pattern: RegExp) => [...svg.matchAll(pattern)].map((match) => match[1]);
  assert.deepEqual(shapes(anvil, /<path d="([^"]*)"/g), shapes(logo, /<path class="m" d="([^"]*)"/g));
  assert.doesNotMatch(anvil, /<circle/);
});
