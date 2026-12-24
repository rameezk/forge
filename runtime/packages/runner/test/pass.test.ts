import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type PolledFrontier, type Ticket, type UrgencyLevel } from '@forge/shared';
import { main } from '../src/pass-main.ts';
import { journaled, leaveOpenPullRequests, startedDispatch } from './helpers.ts';

const blocker = (number: number, github = 'rameezk/forge') => ({ github, number, url: `https://github.com/${github}/issues/${number}` });

const ticket = (github: string, number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/${github}/issues/${number}`,
  parent: null,
  createdAt: `2026-09-28T10:00:${String(number % 60).padStart(2, '0')}Z`,
  forgeReady: true,
  blocked: false,
  forHuman: false,
  unreadableBlockers: 0, blockedBy: [], assignees: [],
  version: `v${number}`,
  ...overrides,
});

const polled = (repository: string, github: string, tickets: Ticket[]): PolledFrontier => ({
  repository,
  github,
  polledAt: '2026-09-29T08:00:00.000Z',
  tickets,
  closed: [], requests: [],
});

interface Scenario {
  frontier: PolledFrontier[];
  maxConcurrent?: number;
  maxOpenPullRequests?: number | null;
  seed?: (store: Store) => void;
  failingUnit?: string;
  failedPolls?: string[];
  diagnosisWorker?: string;
  passes?: number;
  branchRules?: Record<string, string[] | null>;
  order?: 'oldest' | 'urgency';
  priorities?: Record<string, number>;
  grades?: Record<string, { level: UrgencyLevel; uncertain?: boolean }>;
}

const UNIFORM: Record<UrgencyLevel, number> = { critical: 0.25, high: 0.25, normal: 0.25, low: 0.25 };

const gradeTickets = (store: Store, frontier: PolledFrontier[], grades: NonNullable<Scenario['grades']>): void => {
  for (const { repository, tickets } of frontier) {
    for (const { number, version } of tickets) {
      const grade = grades[`${repository}#${number}`];
      if (grade === undefined || version === undefined) continue;
      store.urgency.recordGrade({
        repository,
        number,
        version,
        fingerprint: 'fingerprint',
        model: 'typesafe/jev-1.13',
        probabilities: UNIFORM,
        score: 0.5,
        confidence: grade.uncertain === true ? 0.3 : 0.9,
        level: grade.level,
        uncertain: grade.uncertain === true,
        costUsd: 0,
        gradedAt: '2026-09-29T08:00:00.000Z',
      });
    }
  }
};

const pass = async ({ frontier, maxConcurrent, maxOpenPullRequests, seed, failingUnit, failedPolls = [], diagnosisWorker, passes = 1, branchRules = {}, order, priorities = {}, grades = {} }: Scenario) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-pass-'));
  const configPath = join(stateDir, 'runtime.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      harnesses: { pi: { command: '/bin/false' } },
      workers: {
        builder: { harness: 'pi', model: 'z-ai/glm-5', prompt: '/work-on {url}' },
        diagnoser: { harness: 'pi', model: 'z-ai/glm-5', prompt: 'Find the cause' },
      },
      ...(diagnosisWorker === undefined ? {} : { diagnosis: { worker: diagnosisWorker } }),
      repositories: {
        forge: { github: 'rameezk/forge', on: { ticket: 'builder' }, ...(priorities.forge === undefined ? {} : { priority: priorities.forge }) },
        dotfiles: { github: 'rameezk/dotfiles', on: { ticket: 'builder' }, ...(priorities.dotfiles === undefined ? {} : { priority: priorities.dotfiles }) },
        notes: { github: 'rameezk/notes' },
      },
      dispatch: {
        ...(maxConcurrent === undefined ? {} : { maxConcurrent }),
        ...(maxOpenPullRequests === undefined ? {} : { maxOpenPullRequests }),
        ...(order === undefined ? {} : { order }),
      },
    }),
  );
  const record = join(stateDir, 'systemctl-calls');
  const systemctl = join(stateDir, 'systemctl');
  writeFileSync(
    systemctl,
    `#!/bin/sh\necho "$*" >> "${record}"\ncase "$5" in $FAKE_SYSTEMCTL_FAILING) exit 1 ;; esac\n`,
  );
  chmodSync(systemctl, 0o755);

  const store = Store.open(join(stateDir, 'forge.db'));
  try {
    for (const repository of frontier) {
      store.frontier.replaceFrontier(repository);
      const failures = Object.hasOwn(branchRules, repository.repository)
        ? branchRules[repository.repository]
        : [];
      if (failures !== null && failures !== undefined) {
        store.frontier.recordBranchRules({ repository: repository.repository, github: repository.github, failures });
      }
    }
    for (const repository of failedPolls) {
      store.frontier.recordFrontierError({ repository, github: `rameezk/${repository}`, message: 'GitHub answered 502', failedAt: '2026-09-29T08:05:00.000Z' });
    }
    gradeTickets(store, frontier, grades);
    seed?.(store);
  } finally {
    store.close();
  }

  const { result: code, journal } = await journaled(async () => {
    let last = 0;
    for (let index = 0; index < passes; index += 1) {
      last = await main([], {
        FORGE_RUNTIME_CONFIG: configPath,
        FORGE_STATE_DIR: stateDir,
        FORGE_SYSTEMCTL: systemctl,
        ...(failingUnit === undefined ? {} : { FAKE_SYSTEMCTL_FAILING: failingUnit }),
      });
    }
    return last;
  });
  const started = existsSync(record)
    ? readFileSync(record, 'utf8').trim().split('\n')
    : [];
  return { code, journal, started };
};

test('given a frontier ticket labelled forge:ready, a frontier ticket without it, a queued ticket still blocked, and a labelled ticket in a repository with no worker, when the pass runs, then only the labelled frontier ticket is dispatched, by starting its forge-dispatch unit without waiting for it', async () => {
  const { code, started, journal } = await pass({
    frontier: [
      polled('forge', 'rameezk/forge', [
        ticket('rameezk/forge', 113),
        ticket('rameezk/forge', 114, { forgeReady: false }),
        ticket('rameezk/forge', 115, { blocked: true }),
      ]),
      polled('notes', 'rameezk/notes', [ticket('rameezk/notes', 7)]),
    ],
  });

  assert.equal(code, 0);
  assert.deepEqual(started, ['start --no-block --no-ask-password -- forge-dispatch@forge:113.service']);
  assert.match(journal, /forge#113: started forge-dispatch@forge:113\.service/);
});

test('given a ticket labelled forge:ready in a repository whose default-branch rules failed at the last sync, beside one in a verified repository, when the pass runs, then only the verified repository is dispatched, and the log names the refusal', async () => {
  const { started, journal } = await pass({
    frontier: [
      polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113)]),
      polled('dotfiles', 'rameezk/dotfiles', [ticket('rameezk/dotfiles', 7)]),
    ],
    branchRules: { forge: ['GitHub Actions can approve pull requests'] },
  });

  assert.deepEqual(started, ['start --no-block --no-ask-password -- forge-dispatch@dotfiles:7.service']);
  assert.match(journal, /forge: no new work, GitHub Actions can approve pull requests/);
});

test('given a repository whose default-branch rules were never checked, when the pass runs, then nothing in it is dispatched', async () => {
  const { started } = await pass({
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113)])],
    branchRules: { forge: null },
  });

  assert.deepEqual(started, []);
});

test('given an unblocked ready-for-human ticket labelled forge:ready beside a frontier ticket labelled forge:ready, when the pass runs, then only the agent ticket is dispatched', async () => {
  const { started } = await pass({
    frontier: [
      polled('forge', 'rameezk/forge', [
        ticket('rameezk/forge', 113, { forHuman: true }),
        ticket('rameezk/forge', 114),
      ]),
    ],
  });

  assert.deepEqual(started, ['start --no-block --no-ask-password -- forge-dispatch@forge:114.service']);
});

const OCTOCAT = { login: 'octocat', avatarUrl: 'https://avatars.githubusercontent.com/octocat' };

test('given two frontier tickets labelled forge:ready, one of them assigned, when the pass runs, then only the unassigned ticket is dispatched, and the log says the other was passed over because it is assigned', async () => {
  const { code, started, journal } = await pass({
    frontier: [
      polled('forge', 'rameezk/forge', [
        ticket('rameezk/forge', 113, { assignees: [OCTOCAT] }),
        ticket('rameezk/forge', 114),
      ]),
    ],
  });

  assert.equal(code, 0);
  assert.deepEqual(started, ['start --no-block --no-ask-password -- forge-dispatch@forge:114.service']);
  assert.match(journal, /forge#113: passed over, it is assigned to octocat/);
});

test('given a live dispatch whose ticket has since been assigned, when the pass runs, then the dispatch is left running and nothing new starts for that ticket', async () => {
  const { code, started } = await pass({
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113, { assignees: [OCTOCAT] })])],
    seed: (store) => startedDispatch(store, 'forge', 113, 'run-113', new Date().toISOString()),
  });

  assert.equal(code, 0);
  assert.deepEqual(started, []);
});

test('given maxConcurrent = 1 and two dispatchable tickets, when the pass runs, then only the older is dispatched and the other waits; while the first runs a later pass dispatches nothing, even though the snapshot predates its claim; and once it finishes the next pass dispatches the other', async () => {
  const forge = (tickets: Ticket[]) => polled('forge', 'rameezk/forge', tickets);
  const dotfiles = polled('dotfiles', 'rameezk/dotfiles', [ticket('rameezk/dotfiles', 5, { createdAt: '2026-09-28T11:00:00Z' })]);
  const older = ticket('rameezk/forge', 113, { createdAt: '2026-09-28T10:00:00Z' });

  const first = await pass({ maxConcurrent: 1, frontier: [forge([older]), dotfiles] });
  assert.deepEqual(first.started, ['start --no-block --no-ask-password -- forge-dispatch@forge:113.service']);
  assert.match(first.journal, /dotfiles#5: waits, 1 of 1 workloads would be running/);

  const running = await pass({
    frontier: [forge([older]), dotfiles],
    seed: (store) => startedDispatch(store, 'forge', 113, 'run-113', new Date().toISOString()),
  });
  assert.deepEqual(running.started, []);

  const finished = await pass({
    frontier: [forge([]), dotfiles],
    seed: (store) => {
      const at = new Date().toISOString();
      store.workloads.endDispatch(startedDispatch(store, 'forge', 113, 'run-113', at), { state: 'done', pullRequest: { number: 143, url: 'https://github.com/rameezk/forge/pull/143' } }, at);
    },
  });
  assert.deepEqual(finished.started, ['start --no-block --no-ask-password -- forge-dispatch@dotfiles:5.service']);
});

test('given maxConcurrent = 3, a manual dispatch still running, a stale dispatch, and two dispatchable tickets from the same repository, when the pass runs, then both tickets are dispatched to run in parallel', async () => {
  const { started } = await pass({
    maxConcurrent: 3,
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113), ticket('rameezk/forge', 114)])],
    seed: (store) => {
      startedDispatch(store, 'dotfiles', 9, 'run-9', new Date().toISOString());
      startedDispatch(store, 'dotfiles', 10, 'run-10', '2026-09-01T09:00:00.000Z');
    },
  });

  assert.deepEqual(started, [
    'start --no-block --no-ask-password -- forge-dispatch@forge:113.service',
    'start --no-block --no-ask-password -- forge-dispatch@forge:114.service',
  ]);
});

test('given systemd refuses to start one of two dispatchable tickets, when the pass runs, then the other is still dispatched, the refusal is named, and the pass fails', async () => {
  const { code, started, journal } = await pass({
    maxConcurrent: 2,
    failingUnit: 'forge-dispatch@forge:113.service',
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113), ticket('rameezk/forge', 114)])],
  });

  assert.equal(code, 1);
  assert.deepEqual(started, [
    'start --no-block --no-ask-password -- forge-dispatch@forge:113.service',
    'start --no-block --no-ask-password -- forge-dispatch@forge:114.service',
  ]);
  assert.match(journal, /forge#113: could not start forge-dispatch@forge:113\.service: Command failed/);
  assert.match(journal, /forge#114: started forge-dispatch@forge:114\.service/);
});

test('given maxConcurrent = 1 and an older forge:ready ticket in a repository whose last poll failed, when the pass runs, then its stale snapshot is passed over and the newer ticket from a freshly polled repository is dispatched', async () => {
  const { started } = await pass({
    maxConcurrent: 1,
    frontier: [
      polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113, { createdAt: '2026-09-28T10:00:00Z' })]),
      polled('dotfiles', 'rameezk/dotfiles', [ticket('rameezk/dotfiles', 5, { createdAt: '2026-09-28T11:00:00Z' })]),
    ],
    failedPolls: ['forge'],
  });

  assert.deepEqual(started, ['start --no-block --no-ask-password -- forge-dispatch@dotfiles:5.service']);
});

test('given maxConcurrent = 1, a revision of a pull request still running and a dispatchable ticket, when the pass runs, then nothing is dispatched and the ticket waits for the slot', async () => {
  const { started, journal } = await pass({
    maxConcurrent: 1,
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113)])],
    seed: (store) => {
      const start = store.workloads.startRevision(
        { repository: 'forge', number: 143, url: 'https://github.com/rameezk/forge/pull/143' },
        [],
        'run-revision',
        new Date().toISOString(),
        1,
      );
      assert.ok('started' in start);
    },
  });

  assert.deepEqual(started, []);
  assert.match(journal, /forge#113: waits, 1 of 1 workloads would be running/);
});

const dispatchUnit = (repository: string, number: number): string =>
  `start --no-block --no-ask-password -- forge-dispatch@${repository}:${number}.service`;

test('given 5 open pull requests left by done dispatches and a forge:ready frontier ticket, when the pass runs, then no dispatch unit starts and the log says the ticket waits because 5 of 5 pull requests are open for review', async () => {
  const { started, journal } = await pass({
    maxConcurrent: 5,
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113)])],
    seed: (store) => leaveOpenPullRequests(store, 'forge', 5),
  });

  assert.deepEqual(started, []);
  assert.match(journal, /forge#113: waits, 5 of 5 pull requests are open for review/);
});

test('given 3 open dispatch pull requests, 2 running dispatches, maxConcurrent 5 and two forge:ready tickets, when the pass runs, then no dispatch unit starts', async () => {
  const { started, journal } = await pass({
    maxConcurrent: 5,
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113), ticket('rameezk/forge', 114)])],
    seed: (store) => {
      leaveOpenPullRequests(store, 'forge', 3);
      startedDispatch(store, 'forge', 301, 'run-301', new Date().toISOString());
      startedDispatch(store, 'forge', 302, 'run-302', new Date().toISOString());
    },
  });

  assert.deepEqual(started, []);
  assert.match(journal, /forge#113: waits, 5 of 5 pull requests are open for review/);
  assert.match(journal, /forge#114: waits, 5 of 5 pull requests are open for review/);
});

test('given 3 open dispatch pull requests, nothing running, maxConcurrent 5 and three forge:ready tickets, when the pass runs, then only the two oldest are dispatched and the third waits on the review limit', async () => {
  const { started, journal } = await pass({
    maxConcurrent: 5,
    frontier: [
      polled('forge', 'rameezk/forge', [
        ticket('rameezk/forge', 113, { createdAt: '2026-09-28T10:00:00Z' }),
        ticket('rameezk/forge', 114, { createdAt: '2026-09-28T10:01:00Z' }),
        ticket('rameezk/forge', 115, { createdAt: '2026-09-28T10:02:00Z' }),
      ]),
    ],
    seed: (store) => leaveOpenPullRequests(store, 'forge', 3),
  });

  assert.deepEqual(started, [dispatchUnit('forge', 113), dispatchUnit('forge', 114)]);
  assert.match(journal, /forge#115: waits, 5 of 5 pull requests are open for review/);
});

test('given 3 open dispatch pull requests in one repository, 2 in another and a forge:ready ticket in a third, when the pass runs, then the ticket waits', async () => {
  const { started, journal } = await pass({
    maxConcurrent: 5,
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113)])],
    seed: (store) => {
      leaveOpenPullRequests(store, 'dotfiles', 3);
      leaveOpenPullRequests(store, 'notes', 2);
    },
  });

  assert.deepEqual(started, []);
  assert.match(journal, /forge#113: waits, 5 of 5 pull requests are open for review/);
});

test('given 5 dispatch pull requests of which one is merged, when the pass runs with a forge:ready ticket, then it is dispatched; and the same when one is closed', async () => {
  for (const state of ['merged', 'closed'] as const) {
    const { started } = await pass({
      maxConcurrent: 5,
      frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113)])],
      seed: (store) => leaveOpenPullRequests(store, 'forge', 5, { 2: state }),
    });
    assert.deepEqual(started, [dispatchUnit('forge', 113)]);
  }
});

test('given no maxOpenPullRequests, 4 open dispatch pull requests, maxConcurrent 3 and two forge:ready tickets, when the pass runs, then exactly one dispatch unit starts', async () => {
  const { started, journal } = await pass({
    maxConcurrent: 3,
    frontier: [
      polled('forge', 'rameezk/forge', [
        ticket('rameezk/forge', 113, { createdAt: '2026-09-28T10:00:00Z' }),
        ticket('rameezk/forge', 114, { createdAt: '2026-09-28T10:01:00Z' }),
      ]),
    ],
    seed: (store) => leaveOpenPullRequests(store, 'forge', 4),
  });

  assert.deepEqual(started, [dispatchUnit('forge', 113)]);
  assert.match(journal, /forge#114: waits, 5 of 5 pull requests are open for review/);
});

test('given maxOpenPullRequests null and 10 open dispatch pull requests, when the pass runs with a forge:ready ticket, then it is dispatched', async () => {
  const { started } = await pass({
    maxOpenPullRequests: null,
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113)])],
    seed: (store) => leaveOpenPullRequests(store, 'forge', 10),
  });

  assert.deepEqual(started, [dispatchUnit('forge', 113)]);
});

test('given maxOpenPullRequests 2 and 2 open dispatch pull requests, when the pass runs, then the ticket waits and the log names the configured limit', async () => {
  const { started, journal } = await pass({
    maxOpenPullRequests: 2,
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 113)])],
    seed: (store) => leaveOpenPullRequests(store, 'forge', 2),
  });

  assert.deepEqual(started, []);
  assert.match(journal, /forge#113: waits, 2 of 2 pull requests are open for review/);
});

const failedWith = (reason: 'check-failed' | 'interrupted' | 'no-pull-request') => (store: Store) => {
  store.diagnoses.armDiagnosis('2000-01-01T00:00:00.000Z');
  const at = new Date().toISOString();
  const id = startedDispatch(store, 'forge', 31, 'failed-run', at);
  store.workloads.endDispatch(id, { state: 'failed', reason, detail: null }, at);
};

const diagnosisUnits = (started: string[]): string[] =>
  started.filter((line) => line.includes('forge-diagnose@'));

test('given a diagnosis worker and a dispatch that failed with check-failed, when the pass runs twice, then exactly one forge-diagnose unit starts for it, on its own, whatever the concurrency limit', async () => {
  const { started, journal } = await pass({
    frontier: [],
    maxConcurrent: 1,
    diagnosisWorker: 'diagnoser',
    seed: (store) => {
      failedWith('check-failed')(store);
      startedDispatch(store, 'dotfiles', 9, 'other-run', new Date().toISOString());
    },
    passes: 2,
  });

  const units = diagnosisUnits(started);
  assert.equal(units.length, 1);
  assert.match(units[0] ?? '', /^start --no-block --no-ask-password -- forge-diagnose@[0-9a-f-]{36}\.service$/);
  assert.match(journal, /forge#31: diagnosing failed-run with forge-diagnose@/);
});

test('given a dispatch whose harness died from a signal and a ticket that is now forge:failed, when the pass runs twice, then no new attempt of that ticket starts', async () => {
  const { started } = await pass({
    frontier: [polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 31, { forgeReady: false })])],
    seed: (store) => {
      const at = new Date().toISOString();
      const id = startedDispatch(store, 'forge', 31, 'killed-run', at);
      store.workloads.endDispatch(
        id,
        { state: 'failed', reason: 'errored', detail: 'claude was killed by SIGTERM while tool call toolu_1 (Bash) was in flight' },
        at,
      );
    },
    passes: 2,
  });

  assert.deepEqual(started, []);
});

test('given a diagnosis worker and a dispatch that ended interrupted, when the pass runs, then no diagnosis starts', async () => {
  const { started } = await pass({ frontier: [], diagnosisWorker: 'diagnoser', seed: failedWith('interrupted') });
  assert.deepEqual(diagnosisUnits(started), []);
});

test('given no diagnosis worker and a dispatch that failed with no-pull-request, when the pass runs, then no diagnosis starts', async () => {
  const { started } = await pass({ frontier: [], seed: failedWith('no-pull-request') });
  assert.deepEqual(diagnosisUnits(started), []);
});

test('given a diagnosis unit that cannot be started, when the pass runs again, then the pass tries again', async () => {
  const { started, code } = await pass({
    frontier: [],
    diagnosisWorker: 'diagnoser',
    seed: failedWith('check-failed'),
    failingUnit: 'forge-diagnose@*',
    passes: 2,
  });
  assert.equal(diagnosisUnits(started).length, 2);
  assert.equal(code, 1);
});

const dispatched = (repository: string, number: number): string[] => [
  `start --no-block --no-ask-password -- forge-dispatch@${repository}:${number}.service`,
];

const later = (github: string, number: number, overrides: Partial<Ticket> = {}): Ticket =>
  ticket(github, number, { createdAt: `2026-09-28T11:00:${String(number % 60).padStart(2, '0')}Z`, ...overrides });

test('given the urgency order, one free slot, an older normal ticket in a priority 10 repository and a newer critical ticket in a priority 0 repository, when the pass runs, then the critical ticket is dispatched', async () => {
  const { started } = await pass({
    order: 'urgency',
    priorities: { forge: 10, dotfiles: 0 },
    grades: { 'forge#1': { level: 'normal' }, 'dotfiles#2': { level: 'critical' } },
    frontier: [
      polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 1)]),
      polled('dotfiles', 'rameezk/dotfiles', [later('rameezk/dotfiles', 2)]),
    ],
  });

  assert.deepEqual(started, dispatched('dotfiles', 2));
});

test('given the urgency order, one free slot and two normal tickets, an older one in a priority 0 repository and a newer one in a priority 10 repository, when the pass runs, then the priority 10 ticket is dispatched', async () => {
  const { started } = await pass({
    order: 'urgency',
    priorities: { forge: 0, dotfiles: 10 },
    grades: { 'forge#1': { level: 'normal' }, 'dotfiles#2': { level: 'normal' } },
    frontier: [
      polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 1)]),
      polled('dotfiles', 'rameezk/dotfiles', [later('rameezk/dotfiles', 2)]),
    ],
  });

  assert.deepEqual(started, dispatched('dotfiles', 2));
});

test('given the urgency order and two normal tickets in repositories of equal priority, when the pass runs with one free slot, then the older is dispatched', async () => {
  const { started } = await pass({
    order: 'urgency',
    grades: { 'forge#1': { level: 'normal' }, 'dotfiles#2': { level: 'normal' } },
    frontier: [
      polled('dotfiles', 'rameezk/dotfiles', [later('rameezk/dotfiles', 2)]),
      polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 1)]),
    ],
  });

  assert.deepEqual(started, dispatched('forge', 1));
});

test('given the urgency order, an uncertain critical ticket, an ungraded ticket and a high ticket, when the pass runs, then the high ticket goes first and the other two are ordered as normal', async () => {
  const { started } = await pass({
    order: 'urgency',
    maxConcurrent: 3,
    grades: { 'forge#1': { level: 'critical', uncertain: true }, 'forge#3': { level: 'high' } },
    frontier: [
      polled('forge', 'rameezk/forge', [
        later('rameezk/forge', 3),
        ticket('rameezk/forge', 2),
        ticket('rameezk/forge', 1),
      ]),
    ],
  });

  assert.deepEqual(started, [...dispatched('forge', 3), ...dispatched('forge', 1), ...dispatched('forge', 2)]);
});

test('given the urgency order, a low frontier ticket blocking a queued critical ticket and an older normal frontier ticket, when the pass runs with one free slot, then the low blocker is dispatched', async () => {
  const { started } = await pass({
    order: 'urgency',
    grades: { 'forge#3': { level: 'low' }, 'forge#1': { level: 'normal' }, 'forge#4': { level: 'critical' } },
    frontier: [
      polled('forge', 'rameezk/forge', [
        ticket('rameezk/forge', 1),
        later('rameezk/forge', 3),
        later('rameezk/forge', 4, { blocked: true, blockedBy: [blocker(3)] }),
      ]),
    ],
  });

  assert.deepEqual(started, dispatched('forge', 3));
});

test('given the urgency order, a low frontier ticket blocking a queued ticket that blocks a critical one in a priority 10 repository, and an older normal ticket, when the pass runs with one free slot, then the low ticket is dispatched', async () => {
  const { started } = await pass({
    order: 'urgency',
    priorities: { dotfiles: 10 },
    grades: { 'dotfiles#3': { level: 'low' }, 'dotfiles#4': { level: 'low' }, 'dotfiles#5': { level: 'critical' }, 'forge#1': { level: 'critical' } },
    frontier: [
      polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 1)]),
      polled('dotfiles', 'rameezk/dotfiles', [
        later('rameezk/dotfiles', 3),
        later('rameezk/dotfiles', 4, { blocked: true, blockedBy: [blocker(3, 'rameezk/dotfiles')] }),
        later('rameezk/dotfiles', 5, { blocked: true, blockedBy: [blocker(4, 'rameezk/dotfiles')] }),
      ]),
    ],
  });

  assert.deepEqual(started, dispatched('dotfiles', 3));
});

test('given the oldest order, a newer critical ticket and an older low one, when the pass runs with one free slot, then the older ticket is dispatched', async () => {
  const { started } = await pass({
    order: 'oldest',
    priorities: { dotfiles: 10 },
    grades: { 'forge#1': { level: 'low' }, 'dotfiles#2': { level: 'critical' } },
    frontier: [
      polled('forge', 'rameezk/forge', [ticket('rameezk/forge', 1)]),
      polled('dotfiles', 'rameezk/dotfiles', [later('rameezk/dotfiles', 2)]),
    ],
  });

  assert.deepEqual(started, dispatched('forge', 1));
});
