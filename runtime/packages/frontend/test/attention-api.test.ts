import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '@forge/shared';
import type { AttentionView } from '@forge/shared';
import { createApp, FileTranscriptSource } from '../src/index.ts';
import type { DeployStatus } from '../src/index.ts';
import { textOf } from './html.ts';

const NOW = '2026-10-01T12:00:00.000Z';

const PAGES = ['/', '/workloads', '/insights'];

const deploy = (overrides: Partial<DeployStatus> = {}): DeployStatus => ({ running: null, head: null, error: null, errorSince: null, bumpError: null, bumpErrorSince: null, forge: null, upstream: null, upstreamHead: null, behind: null, ...overrides });

const COHORT = 'typesafe/jev-1.13:abc';

let number = 0;

const BASE = Date.parse('2026-09-29T10:00:00.000Z');

const minute = (index: number): string => new Date(BASE + index * 60_000).toISOString();

const settle = (store: Store, outcome: 'merged' | 'closed', at?: string): void => {
  number += 1;
  store.grades.recordRiskGrade({ repository: 'forge', number: 500 + number, headSha: `old-${number}`, fingerprint: COHORT, model: 'typesafe/jev-1.13', probabilities: { trivial: 0.1, low: 0.7, moderate: 0.15, high: 0.05 }, score: 0.4, confidence: 0.9, level: 'low', uncertain: false, costUsd: 0, gradedAt: '2026-09-29T09:00:00.000Z' });
  store.grades.settleRiskGrade({ repository: 'forge', number: 500 + number, headSha: `old-${number}` }, outcome, at ?? `2026-09-29T10:${String(number % 60).padStart(2, '0')}:00.000Z`);
};

const settleRun = (store: Store, outcomes: readonly ('merged' | 'closed')[], from = 0): void =>
  outcomes.forEach((outcome, index) => settle(store, outcome, minute(from + index)));

const times = (count: number, outcome: 'merged' | 'closed'): ('merged' | 'closed')[] => Array.from({ length: count }, () => outcome);

const pause = (store: Store): void => settleRun(store, [...times(3, 'closed'), ...times(17, 'merged')]);

const watch = (store: Store): void =>
  store.workloads.recordWatchedPullRequests('forge', [{ number: 7, url: 'https://github.com/rameezk/forge/pull/7', closes: [10], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: 'head-7', draft: false, defaultSha: 'main0' }]);

const polled = (store: Store, repository: string): void =>
  store.frontier.replaceFrontier({ repository, github: `rameezk/${repository}`, polledAt: '2026-09-29T08:10:00.000Z', closed: [], requests: [], tickets: [] });

const appOver = (seed: (store: Store) => void, options: { deploy?: DeployStatus | null; grading?: boolean; autoMerge?: boolean } = {}) => {
  const store = Store.open(':memory:');
  seed(store);
  return createApp({
    store,
    transcripts: new FileTranscriptSource(mkdtempSync(join(tmpdir(), 'forge-transcripts-'))),
    css: '',
    logo: '',
    idiomorph: '',
    client: '',
    clock: () => new Date(NOW),
    deployStatus: () => options.deploy ?? null,
    gradingRepositories: options.grading === false ? [] : ['forge'],
    autoMergeRepositories: options.autoMerge === false ? [] : ['forge'],
  });
};

const attentionOf = async (app: ReturnType<typeof appOver>): Promise<AttentionView> => (await app.request('/api/attention')).json() as Promise<AttentionView>;

const MARKERS = ['data-deploy-error', 'data-bump-error', 'data-grading-attention', 'data-auto-merge-paused', 'data-poll-failed', 'data-branch-rules-failing'];

const bandMarkers = (body: string): string[] => {
  const band = body.match(/<[^>]*\sdata-attention-band[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
  return [...band.matchAll(/<p\s[^>]*?\b(data-[a-z-]+)\b/g)].map((match) => match[1]!).filter((marker) => MARKERS.includes(marker));
};

const everyKind = (store: Store): void => {
  watch(store);
  pause(store);
  polled(store, 'forge');
  store.frontier.recordFrontierError({ repository: 'forge', github: 'rameezk/forge', message: 'GitHub answered 401', failedAt: '2026-09-29T08:20:00.000Z' });
  store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['no review', 'no checks'], checkedAt: '2026-09-29T08:25:00.000Z' });
  store.grades.recordGradingAttempt({ repository: 'forge', number: 7, headSha: 'head-7', attemptedAt: '2026-10-01T11:00:00.000Z', category: 'setup', message: 'OpenRouter rejected the key' });
};

test('given a deploy error, a paused auto-merge, and a repository whose poll and branch rules both fail, when the attention route and every page are read, then both list the same four problems in the same order', async () => {
  const app = appOver((store) => {
    pause(store);
    polled(store, 'forge');
    store.frontier.recordFrontierError({ repository: 'forge', github: 'rameezk/forge', message: 'GitHub answered 401', failedAt: '2026-09-29T08:20:00.000Z' });
    store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['no review'] });
  }, { deploy: deploy({ error: 'building the system failed' }), grading: false });

  const items = await attentionOf(app);

  assert.deepEqual(items.map(({ kind, repository }) => [kind, repository]), [['deploy-failed', null], ['auto-merge-paused', null], ['poll-failed', 'forge'], ['branch-rules-failing', 'forge']]);
  for (const page of PAGES) {
    assert.deepEqual(bandMarkers(await (await app.request(page)).text()), ['data-deploy-error', 'data-auto-merge-paused', 'data-poll-failed', 'data-branch-rules-failing'], page);
  }
});

test('given grading has failed with a setup failure, when the attention route and a page are read, then the item says when grading began failing and the band shows that time', async () => {
  const app = appOver((store) => {
    watch(store);
    store.grades.recordGradingAttempt({ repository: 'forge', number: 7, headSha: 'head-7', attemptedAt: '2026-10-01T10:30:00.000Z', category: 'setup', message: 'OpenRouter rejected the key' });
    store.grades.recordGradingAttempt({ repository: 'forge', number: 7, headSha: 'head-7', attemptedAt: '2026-10-01T11:00:00.000Z', category: 'setup', message: 'OpenRouter rejected the key' });
  });

  const [item] = await attentionOf(app);

  assert.equal(item?.kind, 'grading-failing');
  assert.equal(item?.since, '2026-10-01T10:30:00.000Z');
  for (const page of PAGES) {
    const row = (await (await app.request(page)).text()).match(/<[^>]*\sdata-grading-attention[^>]*>[\s\S]*?<\/p>/)?.[0] ?? '';
    assert.match(row, /<time datetime="2026-10-01T10:30:00.000Z"/, page);
  }
});

test('given one problem of each kind, when the attention route is read, then no message holds markup, link words or a relative time and each dashboard path leads to the problem', async () => {
  const app = appOver(everyKind, { deploy: deploy({ error: 'building the system failed', bumpError: 'dispatch refused' }) });

  const items = await attentionOf(app);

  assert.deepEqual(items.map(({ kind }) => kind), ['deploy-failed', 'forge-bump-failed', 'grading-failing', 'auto-merge-paused', 'poll-failed', 'branch-rules-failing']);
  assert.deepEqual(items.map(({ dashboard }) => dashboard), ['/#deploy-error', '/#bump-error', '/insights?tab=risk#grading-status', '/insights?tab=risk#auto-merge', '/#lane-forge', '/#lane-forge']);
  assert.deepEqual(items.map(({ repository }) => repository), [null, null, null, null, 'forge', 'forge']);
  assert.deepEqual(items.map(({ since }) => since), [null, null, '2026-09-29T09:00:00.000Z', minute(9), '2026-09-29T08:20:00.000Z', '2026-09-29T08:25:00.000Z']);
  for (const { message } of items) {
    assert.doesNotMatch(message, /[<>]|See |\bago\b/);
    assert.equal(message, textOf(message));
  }
  assert.equal(items[1]?.message, 'Forge bump: dispatch refused');
  assert.equal(items[0]?.message, 'building the system failed');
});

test('given a status with a deploy error and a bump error, each with its start time, when the attention route and a page are read, then the items carry the times and the band shows them', async () => {
  const app = appOver(() => {}, { deploy: deploy({ error: 'building the system failed', errorSince: '2026-10-01T10:00:00.000Z', bumpError: 'dispatch refused', bumpErrorSince: '2026-10-01T10:05:00.000Z' }) });

  const items = await attentionOf(app);

  assert.deepEqual(items.map(({ kind, since }) => [kind, since]), [['deploy-failed', '2026-10-01T10:00:00.000Z'], ['forge-bump-failed', '2026-10-01T10:05:00.000Z']]);
  for (const page of PAGES) {
    const body = await (await app.request(page)).text();
    for (const marker of ['data-deploy-error', 'data-bump-error']) {
      const row = body.match(new RegExp(`<[^>]*\\s${marker}[^>]*>[\\s\\S]*?</p>`))?.[0] ?? '';
      assert.match(row, /<time datetime="2026-10-01T10:0[05]:00.000Z"/, `${page} ${marker}`);
    }
  }
});

test('given a status file with a deploy error and no start time, when the attention route is read, then the deploy-failed item has a null since', async () => {
  const app = appOver(() => {}, { deploy: deploy({ error: 'building the system failed' }) });

  assert.deepEqual((await attentionOf(app)).map(({ kind, since }) => [kind, since]), [['deploy-failed', null]]);
});

test('given no problem the band would show, when the attention route is read, then the list is empty', async () => {
  const response = await appOver(() => {}, { grading: false, autoMerge: false }).request('/api/attention');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
});

const failPoll = (store: Store, message: string, failedAt: string): void =>
  store.frontier.recordFrontierError({ repository: 'forge', github: 'rameezk/forge', message, failedAt });

test('given a repository whose poll failed and then failed again with a different message, when the attention route is read, then the item has the newer message and the first failure as its start', async () => {
  const app = appOver((store) => {
    polled(store, 'forge');
    failPoll(store, 'GitHub answered 401', '2026-09-29T08:20:00.000Z');
    failPoll(store, 'GitHub answered 502', '2026-09-29T08:30:00.000Z');
  }, { grading: false, autoMerge: false });

  const [item] = await attentionOf(app);

  assert.equal(item?.kind, 'poll-failed');
  assert.match(item?.message ?? '', /502/);
  assert.equal(item?.since, '2026-09-29T08:20:00.000Z');
});

test('given that repository then polled successfully and failed again, when the attention route is read, then the start is the new failure', async () => {
  const app = appOver((store) => {
    polled(store, 'forge');
    failPoll(store, 'GitHub answered 401', '2026-09-29T08:20:00.000Z');
    polled(store, 'forge');
    failPoll(store, 'GitHub answered 502', '2026-09-30T09:00:00.000Z');
  }, { grading: false, autoMerge: false });

  const [item] = await attentionOf(app);

  assert.equal(item?.since, '2026-09-30T09:00:00.000Z');
});

test('given branch rules that failed on different rules while the poll began failing later, when the attention route and a page are read, then each item has its own start and the band shows both', async () => {
  const app = appOver((store) => {
    polled(store, 'forge');
    store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['no review'], checkedAt: '2026-09-29T08:00:00.000Z' });
    store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['no review', 'no checks'], checkedAt: '2026-09-29T08:10:00.000Z' });
    failPoll(store, 'GitHub answered 401', '2026-09-29T08:20:00.000Z');
  }, { grading: false, autoMerge: false });

  const items = await attentionOf(app);

  assert.deepEqual(items.map(({ kind, since }) => [kind, since]), [['poll-failed', '2026-09-29T08:20:00.000Z'], ['branch-rules-failing', '2026-09-29T08:00:00.000Z']]);
  for (const page of PAGES) {
    const body = await (await app.request(page)).text();
    assert.match(body, /data-poll-failed[^>]*>[^]*?<time datetime="2026-09-29T08:20:00.000Z"[^]*?data-branch-rules-failing[^>]*>[^]*?<time datetime="2026-09-29T08:00:00.000Z"/, page);
  }
});

test('given branch rules that recovered and failed again, when the attention route is read, then the start is the new failure', async () => {
  const app = appOver((store) => {
    store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['no review'], checkedAt: '2026-09-29T08:00:00.000Z' });
    store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: [], checkedAt: '2026-09-29T08:10:00.000Z' });
    store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['no checks'], checkedAt: '2026-09-29T08:20:00.000Z' });
  }, { grading: false, autoMerge: false });

  const [item] = await attentionOf(app);

  assert.equal(item?.since, '2026-09-29T08:20:00.000Z');
});

test('given a store from before the start times holding a failing repository, when it is migrated and the failure repeats, then the item has no start', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-store-'));
  const path = join(dir, 'forge.db');
  Store.open(path).close();
  const old = new DatabaseSync(path);
  old.exec(`
    ALTER TABLE frontier_repositories DROP COLUMN failing_since;
    ALTER TABLE frontier_repositories DROP COLUMN branch_rules_since;
    INSERT INTO frontier_repositories (repository, github, polled_at, last_error, failed_at, branch_rules, own_branch_rules)
    VALUES ('forge', 'rameezk/forge', NULL, 'GitHub answered 401', '2026-09-29T08:20:00.000Z', '["no review"]', '["no review"]');
  `);
  old.close();
  const store = Store.open(path);
  failPoll(store, 'GitHub answered 502', '2026-09-29T08:30:00.000Z');
  store.frontier.recordBranchRules({ repository: 'forge', github: 'rameezk/forge', failures: ['no review'], checkedAt: '2026-09-29T08:30:00.000Z' });
  const app = createApp({ store, transcripts: new FileTranscriptSource(dir), css: '', logo: '', idiomorph: '', client: '', clock: () => new Date(NOW), deployStatus: () => null, gradingRepositories: [], autoMergeRepositories: [] });

  const items = await attentionOf(app);

  assert.deepEqual(items.map(({ kind, since }) => [kind, since]), [['poll-failed', null], ['branch-rules-failing', null]]);
});

const pausedSince = async (app: ReturnType<typeof appOver>): Promise<string | null | undefined> =>
  (await attentionOf(app)).find(({ kind }) => kind === 'auto-merge-paused')?.since;

test('given grade outcomes that kept auto-merge live until one took it below the bar, when the attention route and every page are read, then the pause began when that outcome settled and the band shows it', async () => {
  const app = appOver((store) => settleRun(store, [...times(11, 'merged'), ...times(1, 'closed'), ...times(1, 'closed')]));

  assert.equal(await pausedSince(app), minute(12));
  for (const page of PAGES) {
    const row = (await (await app.request(page)).text()).match(/<[^>]*\sdata-auto-merge-paused[^>]*>[\s\S]*?<\/p>/)?.[0] ?? '';
    assert.match(row, new RegExp(`<time datetime="${minute(12)}"`), page);
  }
});

test('given a paused auto-merge and further outcomes that settle without lifting the pause, when the attention route is read, then the pause began at the same time', async () => {
  const app = appOver((store) => settleRun(store, [...times(11, 'merged'), ...times(2, 'closed'), ...times(3, 'merged'), 'closed']));

  assert.equal(await pausedSince(app), minute(12));
});

test('given a pause that lifted and later began again, when the attention route is read, then the pause began when the second one did', async () => {
  const app = appOver((store) => settleRun(store, [...times(10, 'merged'), ...times(2, 'closed'), ...times(20, 'merged'), ...times(3, 'closed')]));

  assert.equal(await pausedSince(app), minute(34));
});
