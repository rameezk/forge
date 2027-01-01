import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { textOf } from './html.ts';

const linksIn = (markup: string): [string, string][] =>
  [...markup.matchAll(/<a\s[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((match) => [textOf(match[2]!), match[1]!]);

const elementWith = (body: string, tag: string, attribute: string): string =>
  body.match(new RegExp(`<${tag}[^>]*\\s${attribute}[^>]*>[\\s\\S]*?</${tag}>`))?.[0] ?? '';

const pageOf = async (path: string, options: Parameters<typeof appOver>[2] = {}): Promise<string> => {
  const response = await appOver(Store.open(':memory:'), undefined, options).request(path);
  assert.equal(response.status, 200, path);
  return response.text();
};

test('given nothing needs attention, when /next is requested, then the Overview has its headline and no attention band', async () => {
  const body = await pageOf('/next');

  const main = body.match(/<main[\s\S]*?<\/main>/)?.[0] ?? '';
  assert.match(main, /<h1[^>]*>0 things need you<\/h1>/);
  assert.doesNotMatch(main, /data-attention-band/);
});

test('given the new UI, when /next is requested, then the menu bar lists the pages, each without a counterpart linking to the current UI', async () => {
  const menu = elementWith(await pageOf('/next'), 'nav', 'data-menu-bar');

  assert.deepEqual(linksIn(menu), [
    ['Overview', '/next'],
    ['Board', '/next/board'],
    ['Queue', '/queue'],
    ['Workloads', '/workloads'],
    ['Insights', '/insights'],
    ['Delivery', '/insights?tab=delivery'],
    ['Cost', '/insights?tab=cost'],
    ['Failures', '/insights?tab=failures'],
    ['Risk', '/insights?tab=risk'],
    ['Size', '/insights?tab=size'],
    ['Box', '/insights?tab=box'],
  ]);
  assert.match(menu, /href="\/next" aria-current="page"/);
  assert.match(menu, /<li><a href="\/insights"[^>]*>Insights<\/a><ul[^>]*aria-label="Insights views"/);
});

test('given a configured display time zone, when /next is requested, then the page footer names it and switches to the current Board', async () => {
  const foot = elementWith(await pageOf('/next', { timeZone: 'Africa/Johannesburg' }), 'footer', 'data-rail-foot');

  assert.match(textOf(foot), /Times in Africa\/Johannesburg/);
  assert.deepEqual(linksIn(foot), [['Back to the current UI', '/']]);
});

test('given the logo, when /next is requested, then the menu bar and the browser tab show its dark form whatever the system appearance', async () => {
  const logo = readFileSync(new URL('../assets/logo.svg', import.meta.url), 'utf8');
  const app = appOver(Store.open(':memory:'), undefined, { logo });
  const body = await (await app.request('/next')).text();

  const href = body.match(/<link rel="icon"[^>]*href="([^"]*)"/)![1]!;
  assert.ok(body.match(/<header[\s\S]*?<\/header>/)![0].includes(`src="${href}"`));
  const served = await (await app.request(href)).text();
  assert.doesNotMatch(served, /prefers-color-scheme/);
  assert.match(served, /\.m\{fill:#D8DEE9\}<\/style>/);
});

test('given the new UI has its own stylesheet, when /next is requested, then it links that one and not the current one', async () => {
  const app = appOver(Store.open(':memory:'), undefined, { css: '.current{}', nextCss: '.next{}' });
  const body = await (await app.request('/next')).text();

  const hrefs = [...body.matchAll(/<link rel="stylesheet" href="([^"]*)"/g)].map((match) => match[1]!);
  assert.equal(hrefs.length, 1);
  assert.match(hrefs[0]!, /^\/assets\/next-[0-9a-f]{16}\.css$/);
  assert.equal(await (await app.request(hrefs[0]!)).text(), '.next{}');
});

test('given the new UI has its own font, when /next is requested, then the dashboard serves the binary under a content-hashed, immutable path', async () => {
  const font = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x80, 0xc3, 0xff]);
  const app = appOver(Store.open(':memory:'), undefined, { font });
  const body = await (await app.request('/next')).text();

  const href = body.match(/@font-face\{[^}]*font-family:"JetBrains Mono";src:url\("([^"]*)"\) format\("woff2"\)/)?.[1] ?? '';
  assert.match(href, /^\/assets\/jetbrains-mono-[0-9a-f]{16}\.woff2$/);
  const served = await app.request(href);
  assert.equal(served.headers.get('content-type'), 'font/woff2');
  assert.match(served.headers.get('cache-control')!, /immutable/);
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), font);
});

test('given the current UI, when the Board is requested, then it declares no font of its own', async () => {
  assert.doesNotMatch(await pageOf('/'), /@font-face|woff2/);
});

test('given a page of the current UI, when it is requested, then its header holds the switch to the new UI', async () => {
  for (const path of ['/', '/queue', '/workloads', '/insights']) {
    const header = (await pageOf(path)).match(/<header[\s\S]*?<\/header>/)![0];

    const link = header.match(/<a\s[^>]*\bdata-ui-switch\b[^>]*>[\s\S]*?<\/a>/)?.[0] ?? '';
    assert.deepEqual(linksIn(link), [['Try the new UI', path === '/' ? '/next/board' : '/next']], path);
  }
});

const pollFailure = { repository: 'forge', github: 'rameezk/forge', message: 'GitHub answered 401 <for> rameezk/forge', failedAt: '2026-09-29T08:20:00.000Z' };

const bandOf = (body: string): string => elementWith(body, 'section', 'data-attention-band');

test('given every kind of problem forge can have, when /next is requested, then its band says what the current band says, above the heading', async () => {
  const store = Store.open(':memory:');
  store.frontier.recordFrontierError(pollFailure);
  store.frontier.recordBranchRules({ repository: 'dotfiles', github: 'rameezk/dotfiles', failures: ['no <required> review'], checkedAt: '2026-09-29T08:25:00.000Z' });
  store.workloads.recordWatchedPullRequests('forge', [{ number: 7, url: 'https://github.com/rameezk/forge/pull/7', closes: [10], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: 'head-7', draft: false, defaultSha: 'main0' }]);
  store.grades.recordGradingAttempt({ repository: 'forge', number: 7, headSha: 'head-7', attemptedAt: '2026-09-29T08:00:00.000Z', category: 'setup', message: 'OpenRouter rejected the key' });
  const app = appOver(store, undefined, {
    clock: () => new Date('2026-09-29T09:00:00.000Z'),
    gradingRepositories: ['forge'],
    disk: () => ({ space: 0.01, inodes: 1 }),
    deployStatus: () => ({ running: null, head: null, error: 'building the system failed', errorSince: '2026-09-29T07:00:00.000Z', bumpError: 'Resource not accessible', bumpErrorSince: '2026-09-29T07:30:00.000Z', forge: null, upstream: null, upstreamHead: null, behind: null }),
  });

  const body = await (await app.request('/next')).text();
  const current = await (await app.request('/')).text();

  assert.equal(textOf(bandOf(body)), textOf(bandOf(current)));
  assert.equal(bandOf(body).match(/<p[\s>]/g)?.length, 6);
  assert.deepEqual(linksIn(bandOf(body)), linksIn(bandOf(current)).map(([label, href]) => [label, href.replace(/^\/#/, '/next/board#')]));
  assert.ok(body.indexOf('<main') < body.indexOf('data-attention-band'));
  assert.ok(body.indexOf('data-attention-band') < body.indexOf('<h1'));
});

const liveDashboard = (t: TestContext) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-next-'));
  const writer = Store.open(join(stateDir, 'forge.db'));
  const reader = Store.open(join(stateDir, 'forge.db'));
  t.after(() => {
    writer.close();
    reader.close();
    rmSync(stateDir, { recursive: true, force: true });
  });
  return { writer, app: appOver(reader, stateDir, { checkIntervalMs: 5 }) };
};

test('given a client streaming events for /next, when a managed repository\'s poll fails, then the stream signals a change and a request shows the item', async (t) => {
  const { app, writer } = liveDashboard(t);
  const loaded = await (await app.request('/next')).text();
  const version = /<span id="live"[^>]* data-version="([^"]*)"/.exec(loaded)![1]!.replaceAll('&quot;', '"');
  assert.equal(bandOf(loaded), '');

  const response = await app.request(`/events?page=%2Fnext&version=${encodeURIComponent(version)}`);
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  t.after(() => reader.cancel());
  writer.frontier.recordFrontierError(pollFailure);

  const signal = await Promise.race([reader.read().then(({ value }) => new TextDecoder().decode(value)), sleep(2000, 'quiet', { ref: false })]);
  assert.match(signal, /^event: change\ndata: \/next\n/);
  assert.match(textOf(bandOf(await (await app.request('/next')).text())), /rameezk\/forge: last poll failed/);
});

const FORGE = '3a822d0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const UPSTREAM = '369554fbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('given the forge commit the box runs, when /next is requested, then the foot of the rail shows what the current footer shows', async () => {
  const states = [
    { forge: FORGE, upstreamHead: FORGE, behind: 0, error: null },
    { forge: FORGE, upstreamHead: UPSTREAM, behind: 3, error: 'building the system failed' },
    { forge: FORGE, upstreamHead: null, behind: null, error: null },
    { forge: null, upstreamHead: null, behind: null, error: null },
  ];
  for (const state of states) {
    const deployStatus = () => ({ running: null, head: null, errorSince: null, bumpError: null, bumpErrorSince: null, upstream: 'rameezk/forge', ...state });
    const forgeOf = async (path: string) => elementWith(await pageOf(path, { deployStatus }), 'div', 'data-forge-status');

    const next = await forgeOf('/next');
    const current = await forgeOf('/');

    assert.notEqual(next, '');
    assert.equal(textOf(next), textOf(current));
    assert.deepEqual(linksIn(next), linksIn(current));
  }
});

test('given the new UI, when /next is requested, then the footer follows the content, so a narrow screen is read in the order it is drawn', async () => {
  const body = await pageOf('/next');

  assert.deepEqual(body.match(/<(header|main|footer)\b/g), ['<header', '<main', '<footer']);
});
