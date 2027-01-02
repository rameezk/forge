import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store, type ClosedTicket, type RefinementRequest, type Ticket } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';

const NOW = '2026-09-30T12:00:00.000Z';

const ticket = (number: number, fields: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: '2026-09-28T10:00:00.000Z',
  forgeReady: false,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0,
  blockedBy: [],
  assignees: [],
  ...fields,
});

const closed = (number: number, fields: Partial<ClosedTicket> = {}): ClosedTicket => ({
  number,
  title: `Closed ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: '2026-09-20T10:00:00.000Z',
  closedAt: '2026-09-29T10:00:00.000Z',
  forHuman: false,
  ...fields,
});

const request = (number: number): RefinementRequest => ({ number, title: `Request ${number}`, url: `https://github.com/rameezk/forge/issues/${number}`, createdAt: '2026-09-27T10:00:00.000Z' });

const pullRequest = (repository: string, number: number) => ({ number, url: `https://github.com/rameezk/${repository}/pull/${number}` });

const dispatch = (store: Store, repository: string, number: number, startedAt = NOW): number => {
  const start = store.workloads.startDispatch({ repository, number, url: `https://github.com/rameezk/${repository}/issues/${number}` }, `run-${repository}-${number}`, startedAt, Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  return start.started;
};

const seeded = (): Store => {
  const store = Store.open(':memory:');
  const parent = { number: 90, title: 'A spec', url: 'https://github.com/rameezk/forge/issues/90' };
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: NOW,
    requests: [request(1)],
    tickets: [
      ticket(2, { blocked: true, forgeReady: true, forHuman: true, parent, unreadableBlockers: 2, blockedBy: [{ github: 'rameezk/forge', number: 3, url: 'https://github.com/rameezk/forge/issues/3' }, { github: 'rameezk/hud', number: 9, url: 'https://github.com/rameezk/hud/issues/9' }] }),
      ticket(3, { forHuman: true, assignees: [{ login: 'octocat', avatarUrl: 'https://avatars.githubusercontent.com/u/1' }] }),
      ticket(4, { awaitingRedispatch: true, parent }),
      ticket(5, { forgeReady: true }),
      ticket(6, { forgeReady: true }),
      ticket(7, { forgeReady: true }),
      ticket(8, { forgeReady: true }),
    ],
    closed: [closed(10, { forHuman: true }), closed(11)],
  });
  store.frontier.replaceFrontier({ repository: 'dotfiles', github: 'rameezk/dotfiles', polledAt: NOW, requests: [], closed: [], tickets: [ticket(1, { url: 'https://github.com/rameezk/dotfiles/issues/1' })] });
  store.frontier.recordFrontierError({ repository: 'dotfiles', github: 'rameezk/dotfiles', message: 'GitHub answered 401', failedAt: NOW });
  store.frontier.recordBranchRules({ repository: 'dotfiles', github: 'rameezk/dotfiles', failures: ['no required review'], checkedAt: NOW });
  const watched = (number: number) => ({ number, url: pullRequest('forge', number).url, closes: [number - 100], newestFeedbackAt: null, mergeable: 'MERGEABLE' as const, headSha: 'head1', draft: false, defaultSha: 'main0' });
  store.workloads.recordWatchedPullRequests('forge', [watched(107), watched(111)]);
  store.grades.recordRiskGrade({ repository: 'forge', number: 107, headSha: 'head1', fingerprint: 'typesafe/jev-1.13:abc', model: 'typesafe/jev-1.13', probabilities: { trivial: 0.02, low: 0.1, moderate: 0.05, high: 0.83 }, score: 0.9, confidence: 0.4, level: 'high', uncertain: true, costUsd: 0.25, gradedAt: NOW });
  store.autoMerge.recordAutoMergeVerdict('forge', 107, 'head1', { verdict: { kind: 'waits', gates: [{ key: 'protected-path', detail: 'it touches flake.nix' }] }, conclusion: 'neutral', checkRunId: 7 });
  store.urgency.recordGrade({ repository: 'forge', number: 3, version: 'v3', fingerprint: 'jev', model: 'typesafe/jev-1.13', probabilities: { critical: 0.4, high: 0.3, normal: 0.2, low: 0.1 }, score: 0.5, confidence: 0.4, level: 'critical', uncertain: true, costUsd: 0, gradedAt: NOW });
  store.urgency.recordAttempt({ repository: 'forge', number: 4, version: 'v4', attemptedAt: NOW, category: 'temporary', message: 'Jev timed out' });
  const failing = store.workloads.startRevision({ repository: 'forge', ...pullRequest('forge', 107) }, [7], 'revision-107', NOW, Number.POSITIVE_INFINITY);
  assert.ok('started' in failing);
  store.workloads.failRevisionStart(failing.started, 'clone failed', NOW);
  store.runs.insertRun(runRecord({ id: 'revision-999', status: 'running', startTime: NOW, endTime: null }));
  assert.ok('started' in store.workloads.startRevision({ repository: 'forge', ...pullRequest('forge', 999) }, [], 'revision-999', NOW, Number.POSITIVE_INFINITY));
  store.runs.insertRun(runRecord({ id: 'run-forge-6', status: 'running', startTime: NOW, endTime: null }));
  dispatch(store, 'forge', 6);
  store.runs.insertRun(runRecord({ id: 'run-forge-8', status: 'error' }));
  store.workloads.endDispatch(dispatch(store, 'forge', 8), { state: 'failed', reason: 'check-failed', detail: 'lint' }, NOW);
  store.workloads.endDispatch(dispatch(store, 'forge', 7), { state: 'done', pullRequest: pullRequest('forge', 107) }, NOW);
  const merged = dispatch(store, 'forge', 11);
  store.workloads.endDispatch(merged, { state: 'done', pullRequest: pullRequest('forge', 111) }, NOW);
  store.workloads.recordPullRequest(merged, { state: 'merged', settledAt: NOW, rework: 0 });
  return store;
};

const boardAt = async (store: Store, path: string): Promise<string> => {
  const response = await appOver(store, undefined, { clock: () => new Date(NOW), maxOpenPullRequests: 1, gradingRepositories: ['forge'], autoMergeRepositories: ['forge'] }).request(path);
  assert.equal(response.status, 200, path);
  return response.text();
};

const lanesIn = (body: string): string[] => body.match(/<section[^>]*\sdata-repository="[^"]*"[\s\S]*?<\/section>/g) ?? [];

const attributeOf = (markup: string, name: string): string => markup.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '';

const columnsIn = (lane: string): [string, string][] =>
  lane
    .split(/(?=<[a-z]+[^>]*\sdata-column=")/)
    .slice(1)
    .map((column) => [attributeOf(column, 'data-column'), column]);

const columnsOf = (lane: string): [string, string[]][] => columnsIn(lane).map(([stage, column]) => [stage, column.match(/<article[\s\S]*?<\/article>/g) ?? []]);

const wordsOf = (markup: string): string[] => textOf(markup.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<time datetime="([^"]*)"[^>]*>[^<]*<\/time>/g, ' $1 ').replace(/(<span[^>]*data-elapsed-since[^>]*>)[^<]*/g, '$1')).split(' ').filter(Boolean).sort();

const linksOf = (card: string): string[] =>
  [...card.matchAll(/<a\s[^>]*\bhref="([^"]*)"/g)].map((match) => match[1]!.replace(/^\/next(?=\/(?:runs|tickets)\/)/, '')).sort();

const destinationOf = (card: string): [string, string] => {
  const link = card.match(/<a\s[^>]*\bdata-card-link\b[^>]*>/)?.[0] ?? '';
  return [attributeOf(link, 'href').replace(/^\/next(?=\/(?:runs|tickets)\/)/, ''), attributeOf(link, 'aria-label').split(':')[0]!];
};

const cardContent = (card: string) => ({
  ticket: attributeOf(card, 'data-ticket'),
  words: wordsOf(card),
  links: [...new Set(linksOf(card))],
  destination: destinationOf(card),
  person: /data-person|data-icon="person"/.test(card),
  assignees: [...card.matchAll(/\sdata-assignee="([^"]*)"/g)].map((match) => match[1]),
});

const laneContent = (lane: string) => ({
  repository: attributeOf(lane, 'data-repository'),
  header: wordsOf((lane.match(/<header data-lane-toggle[\s\S]*?<\/header>/)?.[0] ?? '').replace(/<span data-lane-chevron[\s\S]*?<\/span>/, '')),
  callouts: (lane.match(/<p[^>]*\sdata-(poll-error|branch-rules)[\s\S]*?<\/p>/g) ?? []).map(wordsOf),
  columns: columnsOf(lane).map(([stage, cards]) => [stage, cards.map(cardContent)]),
});

test('given requests and tickets across two repositories, when both Boards are requested, then they show the same lanes, cards, stages, details and links', async () => {
  const store = seeded();

  const current = lanesIn(await boardAt(store, '/')).map(laneContent);
  const next = lanesIn(await boardAt(store, '/next/board')).map(laneContent);

  assert.deepEqual(current.map((lane) => lane.repository).sort(), ['dotfiles', 'forge']);
  assert.deepEqual(
    current.find((lane) => lane.repository === 'forge')!.columns.map(([, cards]) => (cards as { ticket: string }[]).length),
    [1, 1, 1, 1, 1, 2, 1, 1, 2],
  );
  assert.deepEqual(next, current);
});

test('given no repository has been polled, when the Board under /next is requested, then it says so', async () => {
  assert.match(textOf(await boardAt(Store.open(':memory:'), '/next/board')), /Board Group by None Spec No managed repositories have been polled yet\./);
});

const ICONS = [
  ['to-refine', 'person'],
  ['blocked', 'none'],
  ['ready-for-human', 'person'],
  ['ready-for-agent', 'person'],
  ['waiting-for-slot', 'anvil'],
  ['running', 'anvil'],
  ['in-review', 'person'],
  ['failed', 'cross'],
  ['done', 'tick'],
];

const iconOf = (header: string): string => header.match(/data-icon="([^"]*)"/)?.[1] ?? 'none';

test('given the Board under /next, when it is requested, then each stage header carries its icon, in the columns and in a lane', async () => {
  const body = await boardAt(seeded(), '/next/board');

  const columns = [...body.matchAll(/<div data-column-header="([^"]*)"[\s\S]*?<\/div>/g)].map((match) => [match[1], iconOf(match[0])]);
  const lane = columnsIn(lanesIn(body)[0]!).map(([stage, column]) => [stage, iconOf(column.match(/<header data-stage-header[\s\S]*?<\/header>/)![0])]);

  assert.deepEqual(columns, ICONS);
  assert.deepEqual(lane, ICONS);
});

const switchOf = (body: string): string => attributeOf(body.match(/<a\s[^>]*\bdata-ui-switch\b[^>]*>/)?.[0] ?? '', 'href');

test('given either Board, when its switch and the new menu bar are read, then each switch opens the other Board and the menu marks the new one as current', async () => {
  const store = Store.open(':memory:');

  const next = await boardAt(store, '/next/board');

  assert.equal(switchOf(next), '/');
  assert.equal(switchOf(await boardAt(store, '/')), '/next/board');
  assert.equal(switchOf(await boardAt(store, '/?group=spec')), '/next/board?group=spec');
  assert.equal(switchOf(await boardAt(store, '/next/board?group=spec')), '/?group=spec');
  assert.match(next.match(/<nav[^>]*data-menu-bar[\s\S]*?<\/nav>/)![0], /<a href="\/next\/board" aria-current="page"[^>]*>Board<\/a>/);
});

test('given a repository whose poll failed, when the attention band under /next is read, then See lane opens that lane on the new Board', async () => {
  const store = seeded();

  const body = await boardAt(store, '/next/board');
  const band = body.match(/<section[^>]*data-attention-band[\s\S]*?<\/section>/)![0];

  assert.deepEqual([...new Set([...band.matchAll(/href="([^"]*)"/g)].map((match) => match[1]))], ['/next/board#lane-dotfiles']);
  assert.match(body, /<section id="lane-dotfiles"/);
});

test('given a client streaming events for the Board under /next, when a ticket arrives, then the stream signals a change', async (t) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-next-board-'));
  const writer = Store.open(join(stateDir, 'forge.db'));
  const reader = Store.open(join(stateDir, 'forge.db'));
  t.after(() => {
    writer.close();
    reader.close();
    rmSync(stateDir, { recursive: true, force: true });
  });
  const app = appOver(reader, stateDir, { checkIntervalMs: 5 });
  const loaded = await (await app.request('/next/board')).text();
  const version = /<span id="live"[^>]* data-version="([^"]*)"/.exec(loaded)![1]!.replaceAll('&quot;', '"');

  const response = await app.request(`/events?page=%2Fnext%2Fboard&version=${encodeURIComponent(version)}`);
  assert.equal(response.status, 200);
  const stream = response.body!.getReader();
  t.after(() => stream.cancel());
  writer.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: NOW, requests: [], closed: [], tickets: [ticket(2)] });

  const signal = await Promise.race([stream.read().then(({ value }) => new TextDecoder().decode(value)), sleep(2000, 'quiet', { ref: false })]);
  assert.match(signal, /^event: change\ndata: \/next\/board\n/);
});

test('given a card, when the Board under /next is requested, then the link stretched over the card has no tooltip of its own, and the title does', async () => {
  const card = (await boardAt(seeded(), '/next/board')).match(/<article data-ticket="5"[\s\S]*?<\/article>/)![0];

  assert.doesNotMatch(card.match(/<a\s[^>]*data-card-link[^>]*>/)![0], /\stitle=/);
  assert.match(card, /<span title="Ticket 5"[^>]*>Ticket 5<\/span>/);
});

const specRef = (number: number) => ({ number, title: `Spec ${number}`, url: `https://github.com/rameezk/forge/issues/${number}` });

const underSpecs = (): Store => {
  const store = Store.open(':memory:');
  store.frontier.replaceFrontier({
    repository: 'forge',
    github: 'rameezk/forge',
    polledAt: NOW,
    requests: [request(1)],
    tickets: [ticket(2, { parent: specRef(455) }), ticket(3, { parent: specRef(440), forgeReady: true }), ticket(4, { parent: specRef(440) })],
    closed: [closed(10, { parent: specRef(440) })],
  });
  return store;
};

const bandsOf = (lane: string) =>
  lane
    .split(/(?=<div[^>]*\sdata-spec-band=")/)
    .slice(1)
    .map((band) => ({
      spec: attributeOf(band, 'data-spec-band'),
      head: textOf(band.match(/<header[^>]*\sdata-band-head[^>]*>[\s\S]*?<\/header>/)?.[0] ?? ''),
      columns: columnsOf(band).map(([stage, cards]): [string, string[]] => [stage, cards.map((card) => attributeOf(card, 'data-ticket'))]),
    }));

test('given tickets under two specs and loose ones, when both Boards are requested grouped by Spec, then they gather the same cards under the same specs', async () => {
  const store = underSpecs();

  const current = bandsOf(lanesIn(await boardAt(store, '/?group=spec'))[0]!);
  const next = lanesIn(await boardAt(store, '/next/board?group=spec'))[0]!;

  assert.deepEqual(current.map((band) => band.head), ['#440 Spec 440 3 tickets', '#455 Spec 455 1 ticket', 'No spec 1 ticket']);
  assert.deepEqual(bandsOf(next), current);
  assert.match(next, /<a href="https:\/\/github\.com\/rameezk\/forge\/issues\/440"[^>]*>#440<\/a>/);
  assert.doesNotMatch(next, /↳/);
});

const groupControlOf = (body: string): string[][] =>
  [...(body.match(/<nav aria-label="Group by"[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/<a href="([^"]*)"([^>]*)>([^<]*)<\/a>/g)].map(([, href, attributes, label]) => [label ?? '', href ?? '', /aria-current="true"/.test(attributes ?? '') ? 'current' : '']);

test('given the Board under /next, when it is opened with each grouping, then the control marks the one in the address and an unknown one draws no bands', async () => {
  const store = underSpecs();

  assert.deepEqual(groupControlOf(await boardAt(store, '/next/board')), [['None', '/next/board', 'current'], ['Spec', '/next/board?group=spec', '']]);
  assert.deepEqual(groupControlOf(await boardAt(store, '/next/board?group=spec')), [['None', '/next/board', ''], ['Spec', '/next/board?group=spec', 'current']]);
  assert.doesNotMatch(await boardAt(store, '/next/board?group=bogus'), /data-spec-band/);
});

const doneColumn = async (closedTickets: ClosedTicket[]): Promise<string> => {
  const store = Store.open(':memory:');
  store.frontier.replaceFrontier({ repository: 'forge', github: 'rameezk/forge', polledAt: NOW, requests: [], tickets: [], closed: closedTickets });
  return columnsIn(lanesIn(await boardAt(store, '/next/board'))[0]!).find(([stage]) => stage === 'done')![1];
};

const doneOutline = (column: string): string[] =>
  [...column.matchAll(/data-done-day="[^"]*"[^>]*>([^<]*)<|<article data-ticket="(\d+)"/g)].map((match) => match[1] ?? `#${match[2]}`);

test('given tickets closed today, yesterday and earlier, when the Board under /next is requested, then Done lists them as compact rows under a label for each day', async () => {
  const column = await doneColumn([
    closed(1, { closedAt: '2026-09-30T09:05:00.000Z' }),
    closed(2, { closedAt: '2026-09-30T08:00:00.000Z' }),
    closed(3, { closedAt: '2026-09-29T19:59:00.000Z' }),
    closed(4, { closedAt: '2026-09-27T10:00:00.000Z' }),
  ]);

  assert.deepEqual(doneOutline(column), ['Today', '#1', '#2', 'Yesterday', '#3', 'Sun 27 Sep', '#4']);
  assert.match(column, /<time datetime="2026-09-30T09:05:00.000Z"[^>]*>09:05<\/time>/);
});
