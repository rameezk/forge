import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { RefinementRequest, Ticket } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';

const NOW = '2026-11-01T10:45:00.000Z';

const issueUrl = (number: number): string => `https://github.com/rameezk/forge/issues/${number}`;

const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: issueUrl(number),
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

const request = (number: number): RefinementRequest => ({ number, title: `Request ${number}`, url: issueUrl(number), createdAt: '2026-09-28T10:00:00.000Z' });

const frontier = (store: Store, tickets: Ticket[], requests: RefinementRequest[] = []): void =>
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-11-01T10:00:00.000Z', tickets, closed: [], requests });

const overviewOf = async (store: Store, options: Parameters<typeof appOver>[2] = {}): Promise<string> => {
  const response = await appOver(store, undefined, { clock: () => new Date(NOW), ...options }).request('/next');
  assert.equal(response.status, 200);
  return response.text();
};

const headlineOf = (body: string): string => textOf(body.match(/<h1[^>]*>[\s\S]*?<\/h1>/)?.[0] ?? '');

const firstCountOf = (body: string): string => /<a href="\/next#needs-you"[^>]*\baria-label="([^"]*)"/.exec(body)?.[1] ?? '';

for (const [requests, count, headline] of [
  [[], '0 need you', '0 things need you'],
  [[2], '1 needs you', '1 thing needs you'],
  [[2, 3], '2 need you', '2 things need you'],
] as const) {
  test(`given ${requests.length} requests, when the Overview is opened, then its headline gives the activity strip's first count`, async () => {
    const store = Store.open(':memory:');
    frontier(store, [], requests.map(request));

    const body = await overviewOf(store);

    assert.equal(firstCountOf(body), count);
    assert.equal(headlineOf(body), headline);
  });
}

const figuresIn = (body: string, panel: string): [string, string, string][] => {
  const markup = body.match(new RegExp(`<div[^>]*\\sdata-panel="${panel}"[^>]*>[\\s\\S]*?</div>\\s*</div>`))?.[0] ?? '';
  return [...markup.matchAll(/<a\s[^>]*\bhref="([^"]*)"[^>]*\sdata-figure[^>]*>([\s\S]*?)<\/a>/g)].map((match) => {
    const [value, label] = [/data-value[^>]*>([^<]*)</, /data-label[^>]*>([^<]*)</].map((pattern) => textOf(pattern.exec(match[2]!)?.[1] ?? ''));
    return [value!, label!, match[1]!];
  });
};

const dispatched = (store: Store, number: number): number => {
  const start = store.workloads.startDispatch({ repository: 'forge', number, url: issueUrl(number) }, `run-${number}`, '2026-11-01T10:44:00.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  return start.started;
};

const failed = (store: Store, number: number): void =>
  store.workloads.endDispatch(dispatched(store, number), { state: 'failed', reason: 'errored', detail: null }, '2026-11-01T10:44:30.000Z');

const watched = (store: Store, number: number): void =>
  store.workloads.recordWatchedPullRequests('forge', [
    { number, url: `https://github.com/rameezk/forge/pull/${number}`, closes: [], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: `head-${number}`, draft: false, defaultSha: 'main0' },
  ]);

test('given one of each thing needing a person, when the Overview is opened, then each of the five figures shows one, links to its group and the headline says five', async () => {
  const store = Store.open(':memory:');
  failed(store, 2);
  watched(store, 1);
  frontier(store, [ticket(2, { forgeReady: true }), ticket(3, { forHuman: true }), ticket(4)], [request(5)]);

  const body = await overviewOf(store);

  assert.equal(headlineOf(body), '5 things need you');
  assert.deepEqual(figuresIn(body, 'person'), [
    ['1', 'to review', '#in-review'],
    ['1', 'failed', '#failed'],
    ['1', 'to do by hand', '#ready-for-human'],
    ['1', 'to hand off', '#ready-for-agent'],
    ['1', 'to refine', '#to-refine'],
  ]);
});

test('given two of two slots in use, three queued tickets, a blocked ticket and an assigned one, when the Overview is opened, then the forge panel counts what forge has', async () => {
  const store = Store.open(':memory:');
  dispatched(store, 2);
  dispatched(store, 3);
  frontier(store, [
    ...[2, 3, 4, 5, 6].map((number) => ticket(number, { forgeReady: true })),
    ticket(7, { forgeReady: true, blocked: true }),
    ticket(8, { forgeReady: true, assignees: [{ login: 'someone', avatarUrl: 'https://avatars.githubusercontent.com/u/1' }] }),
  ]);

  const body = await overviewOf(store, { maxConcurrent: 2 });

  assert.deepEqual(figuresIn(body, 'forge'), [
    ['2', 'running', '#with-forge'],
    ['3', 'waiting for a slot', '#with-forge'],
    ['1', 'blocked', '#blocked'],
  ]);
  assert.match(textOf(body), /running of 2 slots/);
});

const closed = (number: number, closedAt: string) => ({ number, title: `Closed ${number}`, url: issueUrl(number), parent: null, createdAt: '2026-09-28T10:00:00.000Z', closedAt, forHuman: false });

const barsIn = (body: string): [string, string, boolean][] =>
  [...body.matchAll(/<span[^>]*\sdata-day="([^"]*)"[^>]*\stitle="([^"]*)"[^>]*>/g)].map((match) => [match[1]!, match[2]!, match[0].includes('data-today')]);

test('given tickets closed on three of the last seven days in the display time zone, when the Overview is opened, then the landed panel shows them with a bar for each day', async () => {
  const store = Store.open(':memory:');
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: NOW,
    tickets: [],
    requests: [],
    closed: [
      closed(2, '2026-11-01T08:00:00.000Z'),
      closed(3, '2026-10-31T22:30:00.000Z'),
      closed(4, '2026-10-29T09:00:00.000Z'),
      closed(5, '2026-10-26T09:00:00.000Z'),
      closed(6, '2026-10-25T12:00:00.000Z'),
    ],
  });

  const body = await overviewOf(store, { timeZone: 'Africa/Johannesburg' });

  assert.deepEqual(figuresIn(body, 'landed'), [['4', 'tickets landed', '#done']]);
  assert.match(textOf(body), /2 so far today/);
  assert.deepEqual(barsIn(body), [
    ['2026-10-26', 'Mon: 1 landed', false],
    ['2026-10-27', 'Tue: 0 landed', false],
    ['2026-10-28', 'Wed: 0 landed', false],
    ['2026-10-29', 'Thu: 1 landed', false],
    ['2026-10-30', 'Fri: 0 landed', false],
    ['2026-10-31', 'Sat: 0 landed', false],
    ['2026-11-01', 'Sun: 2 landed', true],
  ]);
  assert.match(body, /role="img" aria-label="Tickets landed on each of the last 7 days: Mon 1, Tue 0, Wed 0, Thu 1, Fri 0, Sat 0, Sun 2"/);
});

test('given nothing running and nothing queued, when the Overview is opened, then no empty row of squares indents the slot note', async () => {
  const body = await overviewOf(Store.open(':memory:'), { maxConcurrent: 1 });

  assert.match(textOf(body), /of 1 slot/);
  assert.doesNotMatch(body, /<span aria-hidden="true" class="flex max-w-\[168px\][^"]*">\s*<\/span>/);
});
