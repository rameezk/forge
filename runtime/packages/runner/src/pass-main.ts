import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  certainUrgencies,
  dispatchOrder,
  errorMessage,
  Store,
  ticketKey,
  type RevisedPullRequest,
  type Ticket,
} from '@forge/shared';
import { diagnosisWorkerOf, dispatchOrderOf, maxConcurrentOf, maxOpenPullRequestsOf, quietPeriodOf, repositoryPrioritiesOf, type RuntimeConfig } from './config.ts';
import { diskReadingOf, holdsNewWork, LOW_DISK_HOLD, type DiskReading } from '@forge/shared';
import { absolutePath, readRuntimeConfig, stateDirOf } from './workload.ts';

const run = promisify(execFile);

const USAGE = 'usage: forge-dispatch-pass';

interface Dispatchable extends Ticket {
  repository: string;
}

const declaresTicketWorker = ({ repositories = {} }: RuntimeConfig, name: string): boolean =>
  Object.hasOwn(repositories, name) && repositories[name]?.on?.ticket !== undefined;

const declaresFeedbackWorker = ({ repositories = {} }: RuntimeConfig, name: string): boolean =>
  Object.hasOwn(repositories, name) && repositories[name]?.on?.feedback !== undefined;

const declaresConflictWorker = ({ repositories = {} }: RuntimeConfig, name: string): boolean =>
  Object.hasOwn(repositories, name) && repositories[name]?.on?.conflict !== undefined;

const NOT_CHECKED = 'its default branch rules have not been checked yet';

const passedOverAsAssigned = (repository: string, { number, assignees }: Ticket): boolean => {
  if (assignees.length === 0) return false;
  console.error(
    `${repository}#${number}: passed over, it is assigned to ${assignees.map(({ login }) => login).join(', ')}`,
  );
  return true;
};

const dispatchable = (
  config: RuntimeConfig,
  store: Store,
  running: ReadonlySet<string>,
): Dispatchable[] => {
  const frontier = store.frontier.listFrontier();
  const order = dispatchOrderOf(config);
  const byOrder = dispatchOrder(frontier, {
    order,
    priorities: repositoryPrioritiesOf(config),
    urgencies: certainUrgencies(store.urgency, frontier, order),
  });
  return frontier
    .filter(({ repository, lastError }) => lastError === null && declaresTicketWorker(config, repository))
    .flatMap(({ repository, tickets }) =>
      tickets
        .filter(
          (ticket) =>
            ticket.forgeReady &&
            !ticket.blocked &&
            !ticket.forHuman &&
            !running.has(ticketKey(repository, ticket.number)) &&
            !passedOverAsAssigned(repository, ticket),
        )
        .map((ticket) => ({ ...ticket, repository })),
    )
    .toSorted(byOrder);
};

type Pending =
  | ({ kind: 'dispatch' } & Dispatchable)
  | ({ kind: 'revision' } & RevisedPullRequest)
  | ({ kind: 'conflict-resolution' } & RevisedPullRequest);

const UNIT_PREFIXES: Record<Pending['kind'], string> = {
  dispatch: 'forge-dispatch',
  revision: 'forge-revise',
  'conflict-resolution': 'forge-resolve-conflicts',
};

const unitOf = (pending: Pending): string =>
  `${UNIT_PREFIXES[pending.kind]}@${pending.repository}:${pending.number}.service`;

const startDiagnoses = async (env: NodeJS.ProcessEnv, systemctl: string, held: boolean): Promise<boolean> => {
  const store = Store.open(join(stateDirOf(env), 'forge.db'));
  let failed = false;
  try {
    store.diagnoses.armDiagnosis(new Date().toISOString());
    for (const { runId, repository, number } of held ? [] : store.diagnoses.undiagnosedFailures()) {
      const diagnosisRunId = randomUUID();
      const unit = `forge-diagnose@${diagnosisRunId}.service`;
      const id = store.diagnoses.startDiagnosis(runId, diagnosisRunId, new Date().toISOString());
      try {
        await run(systemctl, ['start', '--no-block', '--no-ask-password', '--', unit], { env });
        console.error(`${repository}#${number}: diagnosing ${runId} with ${unit}`);
      } catch (error) {
        store.diagnoses.discardDiagnosis(id);
        console.error(`${repository}#${number}: could not start ${unit}: ${errorMessage(error)}`);
        failed = true;
      }
    }
  } finally {
    store.close();
  }
  return failed;
};

export const main = async (
  argv: string[],
  env: NodeJS.ProcessEnv,
  disk?: DiskReading,
): Promise<number> => {
  if (argv.length > 0) throw new Error(USAGE);
  const config = readRuntimeConfig(env);
  const systemctl = absolutePath(env, 'FORGE_SYSTEMCTL');
  const maxConcurrent = maxConcurrentOf(config);
  const maxOpenPullRequests = maxOpenPullRequestsOf(config);
  const store = Store.open(join(stateDirOf(env), 'forge.db'));
  let running: Set<string>;
  let live: number;
  let inReview: number;
  let candidates: Pending[];
  try {
    const now = new Date().toISOString();
    running = new Set(
      store
        .workloads.listDispatches(now)
        .filter(({ state }) => state === 'running')
        .map(({ repository, number }) => ticketKey(repository, number)),
    );
    live = store.workloads.liveWorkloads(now);
    inReview = store.workloads.dispatchesInReview(now);
    const conflicts = store
      .workloads.conflictsDue(now)
      .filter(({ repository }) => declaresConflictWorker(config, repository));
    const resolving = new Set(conflicts.map(({ repository, number }) => ticketKey(repository, number)));
    const rules = new Map(
      store.frontier.listFrontier().map(({ repository, branchRules }) => [repository, branchRules]),
    );
    const everything: Pending[] = [
      ...conflicts.map((pull): Pending => ({ kind: 'conflict-resolution', ...pull })),
      ...store
        .workloads.feedbackDue(now, quietPeriodOf(config))
        .filter(
          ({ repository, number }) =>
            declaresFeedbackWorker(config, repository) && !resolving.has(ticketKey(repository, number)),
        )
        .map((pull): Pending => ({ kind: 'revision', ...pull })),
      ...dispatchable(config, store, running).map((ticket): Pending => ({ kind: 'dispatch', ...ticket })),
    ];
    const verified = ({ repository }: Pending): boolean => rules.get(repository)?.length === 0;
    candidates = everything.filter(verified);
    const refused = new Set(
      everything.filter((pending) => !verified(pending)).map(({ repository }) => repository),
    );
    for (const repository of refused) {
      console.error(`${repository}: no new work, ${rules.get(repository)?.join('; ') ?? NOT_CHECKED}`);
    }
  } finally {
    store.close();
  }

  const held = holdsNewWork(disk ?? diskReadingOf(stateDirOf(env)));
  if (held) console.error(LOW_DISK_HOLD);

  const slots = Math.max(0, maxConcurrent - live);
  const starting: Pending[] = [];
  for (const pending of held ? [] : candidates) {
    const { repository, number } = pending;
    if (starting.length >= slots) {
      console.error(
        `${repository}#${number}: waits, ${maxConcurrent} of ${maxConcurrent} workloads would be running`,
      );
      continue;
    }
    if (pending.kind === 'dispatch' && maxOpenPullRequests !== null) {
      const open = inReview + starting.filter(({ kind }) => kind === 'dispatch').length;
      if (open >= maxOpenPullRequests) {
        console.error(
          `${repository}#${number}: waits, ${open} of ${maxOpenPullRequests} pull requests are open for review`,
        );
        continue;
      }
    }
    starting.push(pending);
  }

  let failed = false;
  if (diagnosisWorkerOf(config) !== null) {
    failed = (await startDiagnoses(env, systemctl, held)) || failed;
  }
  for (const pending of starting) {
    const unit = unitOf(pending);
    try {
      await run(systemctl, ['start', '--no-block', '--no-ask-password', '--', unit], { env });
      console.error(`${pending.repository}#${pending.number}: started ${unit}`);
    } catch (error) {
      console.error(`${pending.repository}#${pending.number}: could not start ${unit}: ${errorMessage(error)}`);
      failed = true;
    }
  }
  return failed ? 1 : 0;
};

if (import.meta.filename === process.argv[1]) {
  main(process.argv.slice(2), process.env)
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(errorMessage(error));
      process.exit(1);
    });
}
