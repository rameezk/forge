import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '@forge/shared';
import { main as measurePullRequests } from '../src/pr-size-main.ts';
import { countAcceptanceCriteria } from '../src/pr-size.ts';
import { APP_ID, fakeGithubApp, routedThrough } from '../../shared/test/fixtures/fake-github-app.ts';
import { git, lines, newRepository, type TestRepository } from './git-repository.ts';
import { startedDispatch } from './helpers.ts';

interface FakePull {
  number: number;
  merged: boolean;
  closedAt: string;
  head: string;
  base?: string;
  ref?: string;
  mergeCommit?: string;
}

const T0 = '2026-12-01T00:00:00Z';
const FIRST_RUN = '2026-12-02T00:00:00.000Z';
const T1 = '2026-12-03T00:00:00Z';
const SECOND_RUN = '2026-12-04T00:00:00.000Z';

const criterion = (scenario: string): string =>
  `- [ ] **${scenario}**\n  - Given a start.\n  - When it acts.\n  - Then it ends.\n`;

const ticketBody = (criteria: number): string =>
  `## What to build\n\n- [ ] not a criterion\n\n## Acceptance criteria\n\n${Array.from({ length: criteria }, (_, index) => criterion(`scenario ${index}`)).join('')}\n## Notes\n\n- [ ] also not a criterion\n`;

const forge = (options: { track?: boolean; testDataPaths?: string[] } = {}) => {
  const origin: TestRepository = newRepository({ 'src/app.ts': lines('app', 10) });
  const main = origin.head();
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-pr-size-'));
  const configPath = join(stateDir, 'runtime.json');
  const writeConfig = (track: boolean | undefined): void =>
    writeFileSync(
      configPath,
      JSON.stringify({
        harnesses: {},
        workers: {},
        repositories: {
          forge: {
            github: 'rameezk/forge',
            ...(track === undefined ? {} : { trackReviewableSize: track }),
            ...(options.testDataPaths === undefined ? {} : { testDataPaths: options.testDataPaths }),
          },
        },
      }),
    );
  writeConfig(options.track);
  const app = fakeGithubApp(['rameezk/forge']);
  const keyPath = join(stateDir, 'github-app-private-key');
  writeFileSync(keyPath, app.privateKey);
  const env = {
    FORGE_RUNTIME_CONFIG: configPath,
    FORGE_STATE_DIR: stateDir,
    FORGE_GITHUB_APP_ID: APP_ID,
    FORGE_GITHUB_APP_PRIVATE_KEY_FILE: keyPath,
  };
  let pulls: FakePull[] = [];
  const listings: string[] = [];
  let ticketBodies: Record<number, string> = {};
  const github: typeof globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/repos/rameezk/forge/pulls' && url.searchParams.get('state') === 'closed') {
      listings.push(`${url.pathname}${url.search}`);
      const page = Number(url.searchParams.get('page') ?? '1');
      const perPage = Number(url.searchParams.get('per_page') ?? '30');
      const listed = pulls
        .toSorted((a, b) => b.closedAt.localeCompare(a.closedAt))
        .slice((page - 1) * perPage, page * perPage)
        .map((pull) => ({
          number: pull.number,
          state: 'closed',
          merged_at: pull.merged ? pull.closedAt : null,
          merge_commit_sha: pull.mergeCommit ?? null,
          closed_at: pull.closedAt,
          updated_at: pull.closedAt,
          head: { sha: pull.head, ref: `branch-${pull.number}` },
          base: { sha: pull.base ?? main, ref: pull.ref ?? 'main' },
        }));
      return new Response(JSON.stringify(listed), { headers: { 'content-type': 'application/json' } });
    }
    const ticket = /^\/repos\/rameezk\/forge\/issues\/(\d+)$/.exec(url.pathname);
    if (ticket !== null) {
      const body = ticketBodies[Number(ticket[1])] ?? ticketBody(4);
      return new Response(JSON.stringify({ number: Number(ticket[1]), body }), {
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`unexpected GitHub request ${url.pathname}`);
  };
  const fetch = routedThrough(app, github);
  const withStore = <T>(use: (store: Store) => T): T => {
    const store = Store.open(join(stateDir, 'forge.db'));
    try {
      return use(store);
    } finally {
      store.close();
    }
  };
  const openedByForge = (...numbers: number[]): void =>
    withStore((store) => {
      for (const number of numbers) {
        const id = startedDispatch(store, 'forge', number + 1000, `run-${number}`, T0);
        store.workloads.endDispatch(
          id,
          { state: 'done', pullRequest: { number, url: `https://github.com/rameezk/forge/pull/${number}` } },
          T0,
        );
      }
    });
  const pullRequest = (number: number, files: Record<string, string>): string => {
    origin.checkout(main);
    origin.write(files);
    const head = origin.commit(`pull request ${number}`);
    git(origin.path, 'update-ref', `refs/pull/${number}/head`, head);
    origin.checkout(main);
    git(origin.path, 'checkout', '-q', '-B', 'main', main);
    return head;
  };
  const mergeInto = (head: string, how: 'squash' | 'merge-commit'): string => {
    git(origin.path, 'checkout', '-q', 'main');
    if (how === 'squash') {
      git(origin.path, 'merge', '--squash', head);
      git(origin.path, 'commit', '-q', '-m', 'squash');
    } else {
      git(origin.path, 'merge', '--no-ff', '-q', '-m', 'merge', head);
    }
    const merged = origin.head();
    origin.write({ 'src/later.ts': lines('later', 50) });
    origin.commit('main moves on');
    return merged;
  };
  const run = (at: string): Promise<number> =>
    measurePullRequests(env, fetch, { cloneUrl: () => origin.path, now: () => at });
  return {
    origin,
    stateDir,
    writeConfig,
    setPulls: (next: FakePull[]) => {
      pulls = next;
    },
    listings,
    setTicketBodies: (next: Record<number, string>) => {
      ticketBodies = next;
    },
    openedByForge,
    pullRequest,
    mergeInto,
    run,
    sizes: () => withStore((store) => store.pullRequestSizes.sizes()),
    startOf: () => withStore((store) => store.pullRequestSizes.startOf('forge')),
  };
};

const mergedPullRequestIsMeasuredOnce = async (how: 'squash' | 'merge-commit'): Promise<void> => {
  const world = forge();
  world.openedByForge(11);
  const forkPoint = world.origin.revision('main');
  const head = world.pullRequest(11, {
    'src/app.ts': lines('app', 10) + lines('feature', 40),
    'package-lock.json': lines('lock', 1500),
  });
  assert.equal(await world.run(FIRST_RUN), 0);
  const mergeCommit = world.mergeInto(head, how);
  world.setPulls([{ number: 11, merged: true, closedAt: T1, head, mergeCommit }]);
  assert.equal(await world.run(SECOND_RUN), 0);
  assert.equal(await world.run(SECOND_RUN), 0);
  assert.deepEqual(world.sizes(), [
    {
      repository: 'forge',
      number: 11,
      headSha: head,
      baseSha: forkPoint,
      merged: true,
      closedAt: T1,
      measuredAt: SECOND_RUN,
      reviewableLines: 40,
      lockfileGeneratedLines: 1500,
      movedLines: 0,
      testDataLines: 0,
      acceptanceCriteria: 4,
    },
  ]);
};

test('given a ticket pull request forge opened that squash merged after the pass first ran, when the pass runs twice, then one row records its breakdown, its final head and that it merged', async () => {
  await mergedPullRequestIsMeasuredOnce('squash');
});

test('given a ticket pull request forge opened that merged with a merge commit, when the pass runs, then it is measured against the base before the merge, not as an empty diff', async () => {
  await mergedPullRequestIsMeasuredOnce('merge-commit');
});

test('given a ticket pull request closed without merging after the pass first ran, when the pass runs, then it is recorded with its breakdown and as closed unmerged', async () => {
  const world = forge();
  world.openedByForge(12);
  const head = world.pullRequest(12, { 'src/app.ts': lines('app', 10) + lines('try', 7) });
  await world.run(FIRST_RUN);
  world.setPulls([{ number: 12, merged: false, closedAt: T1, head }]);
  await world.run(SECOND_RUN);
  const [size] = world.sizes();
  assert.equal(world.sizes().length, 1);
  assert.equal(size?.merged, false);
  assert.equal(size?.reviewableLines, 7);
  assert.equal(size?.lockfileGeneratedLines, 0);
});

test('given a repository whose ticket pull requests all closed before the pass first ran for it, when the pass runs, then nothing is recorded for them, and a ticket pull request closing afterwards is measured', async () => {
  const world = forge();
  world.openedByForge(13, 14);
  const early = world.pullRequest(13, { 'src/early.ts': lines('early', 5) });
  const late = world.pullRequest(14, { 'src/late.ts': lines('late', 6) });
  world.setPulls([{ number: 13, merged: false, closedAt: T0, head: early }]);
  assert.equal(await world.run(FIRST_RUN), 0);
  assert.equal(world.startOf(), FIRST_RUN);
  assert.deepEqual(world.sizes(), []);
  world.setPulls([
    { number: 13, merged: false, closedAt: T0, head: early },
    { number: 14, merged: false, closedAt: T1, head: late },
  ]);
  await world.run(SECOND_RUN);
  assert.deepEqual(
    world.sizes().map(({ number, reviewableLines }) => ({ number, reviewableLines })),
    [{ number: 14, reviewableLines: 6 }],
  );
  assert.equal(world.startOf(), FIRST_RUN);
});

test('given a closed pull request opened by hand and one forge never recorded, when the pass runs, then neither is recorded', async () => {
  const world = forge();
  world.openedByForge(15);
  const ticket = world.pullRequest(15, { 'src/a.ts': lines('a', 3) });
  const byHand = world.pullRequest(16, { 'src/b.ts': lines('b', 4) });
  const docs = world.pullRequest(17, { 'docs/specs/x.md': lines('doc', 9) });
  await world.run(FIRST_RUN);
  world.setPulls([
    { number: 15, merged: false, closedAt: T1, head: ticket },
    { number: 16, merged: false, closedAt: T1, head: byHand },
    { number: 17, merged: false, closedAt: T1, head: docs },
  ]);
  await world.run(SECOND_RUN);
  assert.deepEqual(
    world.sizes().map(({ number }) => number),
    [15],
  );
});

test('given a repository with trackReviewableSize off and a ticket pull request that closes, when the pass runs, then nothing is recorded for it and earlier rows remain', async () => {
  const world = forge();
  world.openedByForge(18, 19, 20);
  const measured = world.pullRequest(18, { 'src/a.ts': lines('a', 2) });
  const skipped = world.pullRequest(19, { 'src/b.ts': lines('b', 3) });
  const regained = world.pullRequest(20, { 'src/c.ts': lines('c', 4) });
  await world.run(FIRST_RUN);
  world.setPulls([{ number: 18, merged: false, closedAt: T1, head: measured }]);
  await world.run(SECOND_RUN);
  assert.equal(world.sizes().length, 1);

  world.writeConfig(false);
  world.setPulls([
    { number: 18, merged: false, closedAt: T1, head: measured },
    { number: 19, merged: false, closedAt: '2026-12-05T00:00:00Z', head: skipped },
  ]);
  await world.run('2026-12-06T00:00:00.000Z');
  assert.deepEqual(
    world.sizes().map(({ number }) => number),
    [18],
  );
  assert.equal(world.startOf(), null);

  world.writeConfig(true);
  await world.run('2026-12-07T00:00:00.000Z');
  assert.deepEqual(
    world.sizes().map(({ number }) => number),
    [18],
  );
  world.setPulls([
    { number: 18, merged: false, closedAt: T1, head: measured },
    { number: 19, merged: false, closedAt: '2026-12-05T00:00:00Z', head: skipped },
    { number: 20, merged: false, closedAt: '2026-12-08T00:00:00Z', head: regained },
  ]);
  await world.run('2026-12-09T00:00:00.000Z');
  assert.deepEqual(
    world.sizes().map(({ number }) => number),
    [18, 20],
  );
});

test('given a pull request whose head cannot be fetched, when the pass runs, then it fails, records nothing and measures the rest', async () => {
  const world = forge();
  world.openedByForge(21, 22);
  const good = world.pullRequest(22, { 'src/g.ts': lines('g', 2) });
  await world.run(FIRST_RUN);
  world.setPulls([
    { number: 21, merged: false, closedAt: T1, head: 'a'.repeat(40) },
    { number: 22, merged: false, closedAt: T1, head: good },
  ]);
  assert.equal(await world.run(SECOND_RUN), 1);
  assert.deepEqual(
    world.sizes().map(({ number }) => number),
    [22],
  );
});

test('given a merged pull request listed without a usable merge commit, when the pass runs, then it fails and records nothing so the next pass tries again', async () => {
  const world = forge();
  world.openedByForge(23);
  const head = world.pullRequest(23, { 'src/m.ts': lines('m', 2) });
  await world.run(FIRST_RUN);
  world.setPulls([{ number: 23, merged: true, closedAt: T1, head }]);
  assert.equal(await world.run(SECOND_RUN), 1);
  world.setPulls([{ number: 23, merged: true, closedAt: T1, head, mergeCommit: '--output=/tmp/x' }]);
  assert.equal(await world.run(SECOND_RUN), 1);
  assert.deepEqual(world.sizes(), []);
});

test('given a repository whose testDataPaths adds a folder, when a ticket pull request adds recorded responses there and a fixture and code, then both kinds of test data are recorded apart from the reviewable lines', async () => {
  const world = forge({ testDataPaths: ['recordings/'] });
  world.openedByForge(16);
  const head = world.pullRequest(16, {
    'src/app.ts': lines('app', 10) + lines('feature', 30),
    'recordings/users.json': lines('user', 300),
    'test/fixtures/page.json': lines('page', 20),
  });
  await world.run(FIRST_RUN);
  world.setPulls([{ number: 16, merged: false, closedAt: T1, head }]);
  await world.run(SECOND_RUN);
  const [size] = world.sizes();
  assert.equal(size?.reviewableLines, 30);
  assert.equal(size?.testDataLines, 320);
});

test('given a ticket pull request that contains a pure move and closes after the pass first ran, when the pass runs, then its recorded breakdown carries the moved lines', async () => {
  const world = forge();
  world.openedByForge(15);
  const head = world.pullRequest(15, { 'src/app.ts': '', 'src/moved.ts': lines('app', 10) });
  await world.run(FIRST_RUN);
  world.setPulls([{ number: 15, merged: false, closedAt: T1, head }]);
  await world.run(SECOND_RUN);
  const [size] = world.sizes();
  assert.equal(size?.movedLines, 10);
  assert.equal(size?.reviewableLines, 0);
});

test('given a ticket with 4 top-level checklist items under its acceptance criteria heading, each with nested lines, when its pull request is measured, then the row carries a count of 4 and other checklists are not counted', async () => {
  const world = forge();
  world.openedByForge(21, 22);
  const four = world.pullRequest(21, { 'src/a.ts': lines('a', 2) });
  const none = world.pullRequest(22, { 'src/b.ts': lines('b', 2) });
  world.setTicketBodies({ 1021: ticketBody(4), 1022: '## What to build\n\n- [ ] a thing\n' });
  await world.run(FIRST_RUN);
  world.setPulls([
    { number: 21, merged: false, closedAt: T1, head: four },
    { number: 22, merged: false, closedAt: T1, head: none },
  ]);
  await world.run(SECOND_RUN);
  assert.deepEqual(
    world.sizes().map(({ number, acceptanceCriteria }) => ({ number, acceptanceCriteria })),
    [
      { number: 21, acceptanceCriteria: 4 },
      { number: 22, acceptanceCriteria: 0 },
    ],
  );
});

test('given ticket bodies with other bullet styles, checked items, CRLF lines and a fenced block under the heading, when criteria are counted, then only top-level checklist items outside fences count until the next heading of the same or a higher level', () => {
  const body = [
    '### Acceptance criteria',
    '',
    '* [x] **one**',
    '  - [ ] nested',
    '+ [ ] **two**',
    '```',
    '# not a heading',
    '- [ ] not an item',
    '```',
    '#### Detail',
    '- [ ] **three**',
    '## Notes',
    '- [ ] outside',
  ].join('\r\n');
  assert.equal(countAcceptanceCriteria(body), 3);
});

test('given a heading line padded with a very long run of spaces, when criteria are counted, then it returns promptly', () => {
  const started = Date.now();
  assert.equal(countAcceptanceCriteria(`# a${' '.repeat(5000)}b\n## Acceptance criteria\n- [ ] one\n`), 1);
  assert.ok(Date.now() - started < 1000);
});
