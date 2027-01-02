import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fingerprintHash, Store } from '@forge/shared';
import { appOver } from './fixtures.ts';
import { linksIn, textOf } from './html.ts';
import { dashboard, GLM, SONNET, seedStore, type Seed } from './insights-seed.ts';

const quick = { seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 };

const SEEDS: Seed[] = [
  { id: 'a1', fingerprint: SONNET, diagnoses: ['skill'], ...quick },
  { id: 'a2', fingerprint: SONNET, kind: 'revision', failed: true, ...quick },
  { id: 'b1', fingerprint: GLM, ...quick },
];

const hash = fingerprintHash(SONNET);
const otherHash = fingerprintHash(GLM);

const pageOf = async (app: ReturnType<typeof dashboard>['app'], path: string): Promise<string> => {
  const response = await app.request(path);
  assert.equal(response.status, 200, path);
  return response.text();
};

const mainOf = (page: string): string => page.match(/<main[\s\S]*?<\/main>/)?.[0] ?? '';

const underNext = (links: [string, string][]): [string, string][] =>
  links.map(([label, href]) => [label, href.replace(/^\/cohorts\//, '/next/cohorts/')]);

for (const [name, query] of [['on its own', ''], ['compared with another', `?against=${otherHash}`]] as const) {
  test(`given a cohort with runs, when its page is opened ${name} in both UIs, then both show the same figures, tables and links`, async () => {
    const { app } = dashboard(SEEDS);

    const current = mainOf(await pageOf(app, `/cohorts/${hash}${query}`));
    const next = mainOf(await pageOf(app, `/next/cohorts/${hash}${query}`));

    assert.match(textOf(current), /Failed Diagnosed .* 2 1 of 2/);
    assert.equal(textOf(next), textOf(current));
    assert.deepEqual(linksIn(next), underNext(linksIn(current)));
    for (const attribute of [/data-field="[^"]*"/g, /data-changed="[^"]*"/g, /data-metric="[^"]*"/g]) {
      assert.deepEqual(next.match(attribute), current.match(attribute));
    }
  });
}

const switchOf = (page: string): string | undefined => page.match(/<a\s+href="([^"]*)"\s+data-ui-switch/)?.[1]?.replaceAll('&amp;', '&');

test('given a cohort page in either UI, when the switch is followed, then the same cohort opens in the other, keeping the comparison', async () => {
  const { app } = dashboard(SEEDS);

  for (const path of [`/cohorts/${hash}`, `/cohorts/${hash}?against=${otherHash}`]) {
    assert.equal(switchOf(await pageOf(app, path)), `/next${path}`, path);
    assert.equal(switchOf(await pageOf(app, `/next${path}`)), path, path);
  }
});

test('given workloads recorded without a fingerprint, when the unknown-config cohort page is opened in both UIs, then both say the same and each switches to the other', async () => {
  const { app } = dashboard([...SEEDS, { id: 'old', ...quick }]);

  const current = await pageOf(app, '/cohorts/unknown');
  const next = await pageOf(app, '/next/cohorts/unknown');

  assert.match(textOf(mainOf(current)), /recorded before fingerprints existed/);
  assert.equal(textOf(mainOf(next)), textOf(mainOf(current)));
  assert.deepEqual(linksIn(mainOf(next)), linksIn(mainOf(current)));
  assert.equal(switchOf(current), '/next/cohorts/unknown');
  assert.equal(switchOf(next), '/cohorts/unknown');
});

test('given no workload of a cohort, when its page under /next is requested, then it is not found', async () => {
  const { app } = dashboard([{ id: 'b1', fingerprint: GLM, ...quick }]);

  assert.equal((await app.request(`/next/cohorts/${'0'.repeat(64)}`)).status, 404);
  assert.equal((await app.request('/next/cohorts/unknown')).status, 404);
});

const LIVE = [
  {
    name: 'a cohort page',
    path: `/next/cohorts/${hash}?against=${otherHash}`,
    happens: 'a workload of the cohort fails',
    write: (store: Store) => seedStore(store, [{ id: 'c1', fingerprint: SONNET, ...quick }]),
  },
  {
    name: 'the unknown-config cohort page',
    path: '/next/cohorts/unknown',
    happens: "a repository's poll fails",
    write: (store: Store) => store.frontier.recordFrontierError({ repository: 'forge', github: 'rameezk/forge', message: 'GitHub answered 401', failedAt: '2026-09-29T08:20:00.000Z' }),
  },
];

for (const { name, path, happens, write } of LIVE) {
  test(`given a client streaming events for ${name} under /next, when ${happens}, then the stream signals a change`, async (t) => {
    const stateDir = mkdtempSync(join(tmpdir(), 'forge-next-cohort-'));
    const writer = Store.open(join(stateDir, 'forge.db'));
    const reader = Store.open(join(stateDir, 'forge.db'));
    t.after(() => {
      writer.close();
      reader.close();
      rmSync(stateDir, { recursive: true, force: true });
    });
    seedStore(writer, SEEDS);
    const app = appOver(reader, stateDir, { checkIntervalMs: 5 });
    const loaded = await (await app.request(path)).text();
    const version = /<span id="live"[^>]* data-version="([^"]*)"/.exec(loaded)![1]!.replaceAll('&quot;', '"');

    const response = await app.request(`/events?page=${encodeURIComponent(path)}&version=${encodeURIComponent(version)}`);
    assert.equal(response.status, 200);
    const stream = response.body!.getReader();
    t.after(() => stream.cancel());
    write(writer);

    const signal = await Promise.race([stream.read().then(({ value }) => new TextDecoder().decode(value)), sleep(2000, 'quiet', { ref: false })]);
    assert.ok(signal.startsWith(`event: change\ndata: ${path}\n`), signal);
  });
}
