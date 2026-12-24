import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '@forge/shared';
import type { FailingGate, GradingFailure, OpenPullRequestView, PolledFrontier, PullRequestsView, RiskGrade, Ticket } from '@forge/shared';
import { createApp, FileTranscriptSource } from '../src/index.ts';

const NOW = '2026-11-01T11:00:00.000Z';

const ticket = (number: number, title = `Ticket ${number}`): Ticket => ({
  number,
  title,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: '2026-09-28T10:07:58Z',
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0, blockedBy: [],
  assignees: [],
});

const frontierOf = (tickets: Ticket[]): PolledFrontier => ({ repository: 'forge', github: 'rameezk/forge', polledAt: '2026-11-01T10:00:00.000Z', tickets, closed: [], requests: [] });

const pullUrl = (number: number): string => `https://github.com/rameezk/forge/pull/${number}`;

const dispatched = (store: Store, number: number): number => {
  const start = store.workloads.startDispatch({ repository: 'forge', number, url: `https://github.com/rameezk/forge/issues/${number}` }, `run-${number}`, '2026-11-01T10:00:00.000Z', Number.POSITIVE_INFINITY, null);
  assert.ok('started' in start);
  return start.started;
};

const openedBy = (store: Store, ticketNumber: number, pull: number): void => {
  store.workloads.endDispatch(dispatched(store, ticketNumber), { state: 'done', pullRequest: { number: pull, url: pullUrl(pull) } }, '2026-11-01T10:30:00.000Z');
};

interface Watched {
  number: number;
  closes?: number[];
  headSha?: string;
  draft?: boolean;
  feedbackAt?: string | null;
}

const watch = (store: Store, pulls: Watched[]): void => {
  store.workloads.recordWatchedPullRequests(
    'forge',
    pulls.map(({ number, closes = [], headSha = `head-${number}`, draft = false, feedbackAt = null }) => ({ number, url: pullUrl(number), closes, newestFeedbackAt: feedbackAt, mergeable: 'MERGEABLE' as const, headSha, draft, defaultSha: 'main0' })),
  );
};

const gradeOf = (number: number, overrides: Partial<RiskGrade> = {}): RiskGrade => ({
  repository: 'forge',
  number,
  headSha: `head-${number}`,
  fingerprint: 'typesafe/jev-1.13:abc',
  model: 'typesafe/jev-1.13',
  probabilities: { trivial: 0.02, low: 0.1, moderate: 0.28, high: 0.6 },
  score: 0.9,
  confidence: 0.6,
  level: 'high',
  uncertain: false,
  costUsd: 0.25,
  gradedAt: '2026-11-01T09:30:00.000Z',
  ...overrides,
});

const read = async (seed: (store: Store) => void, gradingRepositories: string[] = ['forge'], autoMergeRepositories: string[] = [], feedbackRepositories: string[] = []): Promise<OpenPullRequestView[]> => {
  const store = Store.open(':memory:');
  store.frontier.replaceFrontier(frontierOf([ticket(5, 'Five'), ticket(6, 'Six'), ticket(7, 'Seven'), ticket(8, 'Eight')]));
  seed(store);
  const app = createApp({ store, transcripts: new FileTranscriptSource(mkdtempSync(join(tmpdir(), 'forge-transcripts-'))), css: '', logo: '', idiomorph: '', client: '', clock: () => new Date(NOW), gradingRepositories, autoMergeRepositories, feedbackRepositories });
  const res = await app.request('/api/pull-requests');
  assert.equal(res.status, 200);
  return ((await res.json()) as PullRequestsView).pullRequests;
};

const numbersOf = (pulls: OpenPullRequestView[]): number[] => pulls.map(({ number }) => number);

test('given an open pull request that is only watched, one only recorded by a dispatch and one that is both, when /api/pull-requests is read, then each is listed once and only the one that is not watched has a null draft', async () => {
  const pulls = await read((store) => {
    openedBy(store, 5, 105);
    openedBy(store, 6, 106);
    watch(store, [{ number: 21, draft: true }, { number: 106, closes: [6] }]);
  });

  assert.deepEqual(numbersOf(pulls), [21, 105, 106]);
  assert.deepEqual(pulls.map(({ draft }) => draft), [true, null, false]);
  assert.deepEqual(pulls.map(({ url }) => url), [pullUrl(21), pullUrl(105), pullUrl(106)]);
  assert.deepEqual(pulls.map(({ tickets }) => tickets), [[], [{ number: 5, title: 'Five' }], [{ number: 6, title: 'Six' }]]);
});

test('given a pull request closing a ticket that has left the frontier snapshot and another closing two tickets, when /api/pull-requests is read, then each ticket carries its title or null', async () => {
  const pulls = await read((store) => {
    watch(store, [{ number: 31, closes: [7, 99] }, { number: 32, closes: [7, 8] }]);
  });

  assert.deepEqual(pulls.find(({ number }) => number === 31)?.tickets, [{ number: 7, title: 'Seven' }, { number: 99, title: null }]);
  assert.deepEqual(pulls.find(({ number }) => number === 32)?.tickets, [{ number: 7, title: 'Seven' }, { number: 8, title: 'Eight' }]);
});

test('given a pull request whose ticket has a running dispatch, one left open by a failed dispatch and one that has closed, when /api/pull-requests is read, then none of them is listed', async () => {
  const pulls = await read((store) => {
    const stillOpen = [{ number: 41, closes: [5] }, { number: 42, closes: [6] }];
    watch(store, [...stillOpen, { number: 43 }]);
    watch(store, stillOpen);
    dispatched(store, 5);
    const failed = dispatched(store, 6);
    store.workloads.endDispatch(failed, { state: 'failed', reason: 'check-failed', detail: null }, '2026-11-01T10:30:00.000Z');
  });

  assert.deepEqual(pulls, []);
});

test('given a pull request a dispatch recorded and a later failed dispatch on its ticket, when /api/pull-requests is read, then it is not listed', async () => {
  const pulls = await read((store) => {
    openedBy(store, 5, 105);
    store.workloads.endDispatch(dispatched(store, 5), { state: 'failed', reason: 'check-failed', detail: null }, '2026-11-01T10:40:00.000Z');
  });

  assert.deepEqual(pulls, []);
});

test('given one pull request with an uncertain grade and one with a certain grade, when /api/pull-requests is read, then both are graded and only the uncertain one carries its runner-up', async () => {
  const pulls = await read((store) => {
    watch(store, [{ number: 51 }, { number: 52 }]);
    store.grades.recordRiskGrade(gradeOf(51, { uncertain: true }));
    store.grades.recordRiskGrade(gradeOf(52, { level: 'low', confidence: 0.9, probabilities: { trivial: 0.05, low: 0.9, moderate: 0.03, high: 0.02 } }));
  });

  assert.deepEqual(pulls[0]?.risk, { state: 'graded', level: 'high', confidence: 0.6, uncertain: true, gradedAt: '2026-11-01T09:30:00.000Z', runnerUp: 'moderate' });
  assert.deepEqual(pulls[1]?.risk, { state: 'graded', level: 'low', confidence: 0.9, uncertain: false, gradedAt: '2026-11-01T09:30:00.000Z' });
});

test('given a head waiting for its grade, a head whose grading was declined and a pull request in a repository without grading, when /api/pull-requests is read, then their risk states are pending, not-graded with the category and off', async () => {
  const seed = (store: Store): void => {
    watch(store, [{ number: 61 }, { number: 62 }]);
    store.grades.recordGradingAttempt({ repository: 'forge', number: 62, headSha: 'head-62', attemptedAt: '2026-11-01T10:00:00.000Z', category: 'declined' satisfies GradingFailure, message: 'Jev declined to answer' });
  };

  const graded = await read(seed);
  assert.deepEqual(graded.map(({ risk }) => risk), [{ state: 'pending' }, { state: 'not-graded', category: 'declined' }]);

  const ungraded = await read(seed, []);
  assert.deepEqual(ungraded.map(({ risk }) => risk), [{ state: 'off' }, { state: 'off' }]);
});

test('given a grade for an earlier head, when /api/pull-requests is read, then the pull request is pending', async () => {
  const pulls = await read((store) => {
    watch(store, [{ number: 71, headSha: 'old' }]);
    store.grades.recordRiskGrade(gradeOf(71, { headSha: 'old' }));
    watch(store, [{ number: 71, headSha: 'new' }]);
  });

  assert.deepEqual(pulls.map(({ risk }) => risk), [{ state: 'pending' }]);
});

const settleHistory = (store: Store, held: number, failed: number): void => {
  for (let index = 0; index < held + failed; index += 1) {
    const number = 900 + index;
    store.grades.recordRiskGrade(gradeOf(number, { headSha: `old-${number}`, level: 'low' }));
    store.grades.settleRiskGrade({ repository: 'forge', number, headSha: `old-${number}` }, index < failed ? 'closed' : 'merged', `2026-10-01T10:${String(index).padStart(2, '0')}:00.000Z`);
  }
};

const live = (store: Store): void => settleHistory(store, 20, 0);
const paused = (store: Store): void => settleHistory(store, 10, 10);

const candidate = (store: Store, number: number, gates: FailingGate[] | null): void => {
  store.grades.recordRiskGrade(gradeOf(number, { level: 'low', confidence: 0.9 }));
  if (gates !== null) store.autoMerge.recordAutoMergeVerdict('forge', number, `head-${number}`, { verdict: { kind: 'waits', gates }, conclusion: 'neutral', checkRunId: number });
};

const outlooks = (pulls: OpenPullRequestView[]): Record<number, string> => Object.fromEntries(pulls.map(({ number, autoMerge }) => [number, autoMerge.outlook]));

const PENDING: FailingGate = { key: 'checks-pending', detail: '1 check pending' };
const PROTECTED: FailingGate = { key: 'protected-path', detail: 'touches infra/' };

test('given a candidate whose recorded gates fail only on pending checks while auto-merge is live, when /api/pull-requests is read, then it will auto-merge and its gates name the pending checks', async () => {
  const pulls = await read((store) => {
    live(store);
    watch(store, [{ number: 81 }]);
    candidate(store, 81, [PENDING]);
  }, ['forge'], ['forge']);

  assert.deepEqual(pulls[0]?.autoMerge, { outlook: 'will-auto-merge', gates: [PENDING] });
});

test('given a candidate that touches a protected path and also has pending checks, when /api/pull-requests is read, then its outlook is none and its gates name both', async () => {
  const pulls = await read((store) => {
    live(store);
    watch(store, [{ number: 82 }]);
    candidate(store, 82, [PENDING, PROTECTED]);
  }, ['forge'], ['forge']);

  assert.deepEqual(pulls[0]?.autoMerge, { outlook: 'none', gates: [PENDING, PROTECTED] });
});

test('given a repository that auto-merges and heads with no grade, a temporary failure, no checked gates, a declined grade and a too-large grade, when /api/pull-requests is read, then the first three are undecided and the last two are none', async () => {
  const pulls = await read((store) => {
    live(store);
    watch(store, [{ number: 91 }, { number: 92 }, { number: 93 }, { number: 94 }, { number: 95 }]);
    const failed = (number: number, category: GradingFailure): void =>
      store.grades.recordGradingAttempt({ repository: 'forge', number, headSha: `head-${number}`, attemptedAt: '2026-11-01T10:00:00.000Z', category, message: category });
    failed(92, 'temporary');
    failed(94, 'declined');
    failed(95, 'too-large');
    candidate(store, 93, null);
  }, ['forge'], ['forge']);

  assert.deepEqual(outlooks(pulls), { 91: 'undecided', 92: 'undecided', 93: 'undecided', 94: 'none', 95: 'none' });
});

test('given auto-merge is paused, a pull request both held and sampled, one sampled and one candidate neither, when /api/pull-requests is read, then their outlooks are held, sampled and paused', async () => {
  const pulls = await read((store) => {
    paused(store);
    watch(store, [{ number: 101 }, { number: 102 }, { number: 103 }]);
    candidate(store, 101, []);
    candidate(store, 102, []);
    candidate(store, 103, []);
    store.autoMerge.recordHold('forge', 101, true);
    store.autoMerge.recordSample('forge', 101, true, NOW);
    store.autoMerge.recordSample('forge', 102, true, NOW);
  }, ['forge'], ['forge']);

  assert.deepEqual(outlooks(pulls), { 101: 'held', 102: 'sampled', 103: 'paused' });
});

test('given a repository that has not opted in to auto-merge, when /api/pull-requests is read, then a candidate is none with no gates', async () => {
  const pulls = await read((store) => {
    live(store);
    watch(store, [{ number: 111 }]);
    candidate(store, 111, [PENDING]);
  });

  assert.deepEqual(pulls[0]?.autoMerge, { outlook: 'none', gates: [] });
});

test('given a candidate that waits on pending checks while auto-merge is warming up, when /api/pull-requests is read, then its outlook is none', async () => {
  const pulls = await read((store) => {
    watch(store, [{ number: 121 }]);
    candidate(store, 121, [PENDING]);
  }, ['forge'], ['forge']);

  assert.equal(pulls[0]?.autoMerge.outlook, 'none');
});

test('given a draft and a pull request with open feedback and no checked gates, when /api/pull-requests is read, then both are none', async () => {
  const pulls = await read((store) => {
    live(store);
    store.workloads.recordWatchedPullRequests('forge', [
      { number: 131, url: pullUrl(131), closes: [], newestFeedbackAt: null, mergeable: 'MERGEABLE', headSha: 'head-131', draft: true, defaultSha: 'main0' },
      { number: 132, url: pullUrl(132), closes: [], newestFeedbackAt: '2026-11-01T10:30:00.000Z', mergeable: 'MERGEABLE', headSha: 'head-132', draft: false, defaultSha: 'main0' },
    ]);
    candidate(store, 131, null);
    candidate(store, 132, null);
  }, ['forge'], ['forge']);

  assert.deepEqual(outlooks(pulls), { 131: 'none', 132: 'none' });
});

test('given a candidate whose recorded verdict is that auto-merge merges nothing, when /api/pull-requests is read, then its outlook is none', async () => {
  const pulls = await read((store) => {
    live(store);
    watch(store, [{ number: 141 }]);
    candidate(store, 141, null);
    store.autoMerge.recordAutoMergeVerdict('forge', 141, 'head-141', { verdict: { kind: 'merges-nothing', failures: ['merge refused'] }, conclusion: 'neutral', checkRunId: 141 });
  }, ['forge'], ['forge']);

  assert.deepEqual(pulls[0]?.autoMerge, { outlook: 'none', gates: [] });
});

const START = '2026-11-01T10:00:00.000Z';
const END = '2026-11-01T10:20:00.000Z';
const LATER = '2026-11-01T10:40:00.000Z';

const failedRevision = (store: Store, number: number, startedFrom: string | null, pushed: string | null, runId = `revision-${number}`): number => {
  const start = store.workloads.startRevision({ repository: 'forge', number, url: pullUrl(number) }, [], runId, START, Number.POSITIVE_INFINITY, startedFrom);
  assert.ok('started' in start);
  if (pushed !== null) store.workloads.recordRevisionPush(start.started, pushed);
  store.workloads.endRevision(start.started, 'failed', END, { reason: 'unanswered', detail: 'https://github.com/rameezk/forge/pull/9#comment' });
  return start.started;
};

const failureAt = async (head: string, seed: (store: Store) => void = (store) => void failedRevision(store, 21, 'head-before', 'head-after')) => {
  const pulls = await read((store) => {
    watch(store, [{ number: 21, headSha: head }]);
    seed(store);
  });
  return pulls.find(({ number }) => number === 21)?.failure;
};

test('given a pull request whose latest revision failed, when /api/pull-requests is read at the head it started from, at the head it pushed and after someone else pushed, then failure is present the first two times and null the third', async () => {
  const atStart = await failureAt('head-before');
  const atPushed = await failureAt('head-after');
  const afterOthers = await failureAt('head-elsewhere');

  assert.deepEqual(atStart, { kind: 'revision', reason: 'unanswered', detail: 'https://github.com/rameezk/forge/pull/9#comment', diagnosis: null, dashboard: '/runs/revision-21', failedStarts: 0 });
  assert.deepEqual(atPushed, atStart);
  assert.equal(afterOthers, null);
});

test('given a revision recorded before it knew its starting head, when /api/pull-requests is read at any head, then its failure stays until a later one succeeds', async () => {
  const failure = await failureAt('head-elsewhere', (store) => void failedRevision(store, 21, null, null));

  assert.equal(failure?.kind, 'revision');
});

test('given a failed revision followed by a conflict resolution that is done, when /api/pull-requests is read, then failure is null', async () => {
  const failure = await failureAt('head-before', (store) => {
    failedRevision(store, 21, 'head-before', null);
    const resolution = store.workloads.startConflictResolution({ repository: 'forge', number: 21, url: pullUrl(21) }, [], 'resolution-21', LATER, Number.POSITIVE_INFINITY, { headSha: 'head-before', defaultSha: 'main0' });
    assert.ok('started' in resolution);
    store.workloads.endConflictResolution(resolution.started, 'done', '2026-11-01T10:50:00.000Z');
  });

  assert.equal(failure, null);
});

test('given a conflict resolution that failed to start three times, when /api/pull-requests is read, then failure is a not-started conflict resolution with three failed starts and no run path', async () => {
  const failure = await failureAt('head-before', (store) => {
    for (const minute of [1, 2, 3]) store.workloads.recordConflictResolutionStartFailure({ repository: 'forge', number: 21, url: pullUrl(21) }, `clone failed ${minute}`, `2026-11-01T10:0${minute}:00.000Z`);
  });

  assert.deepEqual(failure, { kind: 'conflict-resolution', reason: 'not-started', detail: 'clone failed 3', diagnosis: null, dashboard: null, failedStarts: 3 });
});

test('given a failed revision with a finished diagnosis and a later one still running, when /api/pull-requests is read, then failure carries the diagnosis without its evidence and the running one is ignored', async () => {
  const failure = await failureAt('head-before', (store) => {
    failedRevision(store, 21, 'head-before', null);
    const diagnosis = store.diagnoses.startDiagnosis('revision-21', 'diagnosis-21', END);
    store.diagnoses.endDiagnosis(diagnosis, 'done', END, { verdict: { category: 'worker', evidence: [], suggestedFix: 'Fix it.' } });
    store.workloads.startConflictResolution({ repository: 'forge', number: 21, url: pullUrl(21) }, [], 'resolution-21', '2026-11-01T10:59:30.000Z', Number.POSITIVE_INFINITY, { headSha: 'head-before', defaultSha: 'main0' });
  });

  assert.deepEqual(failure?.diagnosis, { state: 'done', category: 'worker', suggestedFix: 'Fix it.' });
});

const FEEDBACK_AT = '2026-11-01T10:55:00.000Z';

test('given one pull request with a running revision and one with a running conflict resolution, when /api/pull-requests is read, then their working values are revision and conflict-resolution', async () => {
  const pulls = await read((store) => {
    watch(store, [{ number: 51 }, { number: 52 }, { number: 53 }]);
    const started = store.workloads.startRevision({ repository: 'forge', number: 51, url: pullUrl(51) }, [], 'run-rev', '2026-11-01T10:59:30.000Z', Number.POSITIVE_INFINITY);
    assert.ok('started' in started);
    const resolving = store.workloads.startConflictResolution({ repository: 'forge', number: 52, url: pullUrl(52) }, [], 'run-res', '2026-11-01T10:59:30.000Z', Number.POSITIVE_INFINITY, { headSha: 'head-52', defaultSha: 'main0' });
    assert.ok('started' in resolving);
  });

  assert.deepEqual(pulls.map(({ number, working }) => [number, working]), [[51, 'revision'], [52, 'conflict-resolution'], [53, null]]);
});

test('given two pull requests with unconsumed feedback, one in a repository with a feedback worker and one without, when /api/pull-requests is read, then only the first is working on feedback', async () => {
  const store = Store.open(':memory:');
  store.workloads.recordWatchedPullRequests('forge', [{ number: 61, url: pullUrl(61), closes: [], newestFeedbackAt: FEEDBACK_AT, mergeable: 'MERGEABLE', headSha: 'h61', draft: false, defaultSha: 'main0' }]);
  store.workloads.recordWatchedPullRequests('site', [{ number: 62, url: 'https://github.com/rameezk/site/pull/62', closes: [], newestFeedbackAt: FEEDBACK_AT, mergeable: 'MERGEABLE', headSha: 'h62', draft: false, defaultSha: 'main0' }]);
  const app = createApp({ store, transcripts: new FileTranscriptSource(mkdtempSync(join(tmpdir(), 'forge-transcripts-'))), css: '', logo: '', idiomorph: '', client: '', clock: () => new Date(NOW), feedbackRepositories: ['forge'] });
  const { pullRequests } = (await (await app.request('/api/pull-requests')).json()) as PullRequestsView;

  assert.deepEqual(pullRequests.map(({ repository, working }) => [repository, working]), [['forge', 'feedback'], ['site', null]]);
});

test('given a pull request whose revision failed and gave its feedback back, when /api/pull-requests is read, then it is not working', async () => {
  const pulls = await read(
    (store) => {
      watch(store, [{ number: 71, feedbackAt: FEEDBACK_AT }]);
      const started = store.workloads.startRevision({ repository: 'forge', number: 71, url: pullUrl(71) }, [], 'run-rev', '2026-11-01T10:56:00.000Z', Number.POSITIVE_INFINITY);
      assert.ok('started' in started);
      store.workloads.endRevision(started.started, 'failed', '2026-11-01T10:58:00.000Z', { reason: 'crashed', detail: null });
    },
    ['forge'],
    [],
    ['forge'],
  );

  assert.equal(pulls[0]?.working, null);
});

test('given a pull request with feedback a revision has not consumed in a repository with a feedback worker, when /api/pull-requests is read, then it is working on feedback', async () => {
  const pulls = await read((store) => watch(store, [{ number: 81, feedbackAt: FEEDBACK_AT }]), ['forge'], [], ['forge']);

  assert.equal(pulls[0]?.working, 'feedback');
});
