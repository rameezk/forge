import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  errorMessage,
  readQueue,
  Store,
  diskReadingOf,
  LOW_DISK_HOLD,
  type DiskReading,
  type Queue,
  type QueueEntry,
  type QueueSettings,
  type QueueWait,
} from '@forge/shared';
import { diagnosisWorkerOf, dispatchOrderOf, maxConcurrentOf, maxOpenPullRequestsOf, quietPeriodOf, type RuntimeConfig } from './config.ts';
import { absolutePath, readRuntimeConfig, stateDirOf } from './workload.ts';

const run = promisify(execFile);

const USAGE = 'usage: forge-dispatch-pass';

const NOT_CHECKED = 'its default branch rules have not been checked yet';

const settingsOf = (config: RuntimeConfig, disk: DiskReading): QueueSettings => ({
  repositories: config.repositories ?? {},
  maxConcurrent: maxConcurrentOf(config),
  maxOpenPullRequests: maxOpenPullRequestsOf(config),
  order: dispatchOrderOf(config),
  quietPeriodSeconds: quietPeriodOf(config),
  disk,
});

const waitLine = (wait: QueueWait): string => {
  switch (wait.reason) {
    case 'full':
      return `${wait.maxConcurrent} of ${wait.maxConcurrent} workloads would be running`;
    case 'review-limit':
      return `${wait.open} of ${wait.maxOpenPullRequests} pull requests are open for review`;
  }
};

const UNIT_PREFIXES: Record<QueueEntry['kind'], string> = {
  dispatch: 'forge-dispatch',
  revision: 'forge-revise',
  'conflict-resolution': 'forge-resolve-conflicts',
};

const unitOf = ({ kind, repository, number }: QueueEntry): string =>
  `${UNIT_PREFIXES[kind]}@${repository}:${number}.service`;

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
  const store = Store.open(join(stateDirOf(env), 'forge.db'));
  let queue: Queue;
  try {
    queue = readQueue(store, settingsOf(config, disk ?? diskReadingOf(stateDirOf(env))), new Date().toISOString());
  } finally {
    store.close();
  }

  for (const { repository, number, assignees } of queue.assigned) {
    console.error(
      `${repository}#${number}: passed over, it is assigned to ${assignees.map(({ login }) => login).join(', ')}`,
    );
  }
  const stopped = new Map(
    queue.held.flatMap(({ repository, holds }) =>
      holds.flatMap((hold): [string, string[] | null][] =>
        hold.reason === 'branch-rules' ? [[repository, hold.failures]] : [],
      ),
    ),
  );
  for (const [repository, failures] of stopped) {
    console.error(`${repository}: no new work, ${failures?.join('; ') ?? NOT_CHECKED}`);
  }

  const held = queue.newWorkHeld !== null;
  if (held) console.error(LOW_DISK_HOLD);

  const starting: QueueEntry[] = [];
  for (const entry of held ? [] : queue.entries) {
    if (entry.wait === null) starting.push(entry);
    else {
      console.error(`${entry.repository}#${entry.number}: waits, ${waitLine(entry.wait)}`);
    }
  }

  let failed = false;
  if (diagnosisWorkerOf(config) !== null) {
    failed = (await startDiagnoses(env, systemctl, held)) || failed;
  }
  for (const entry of starting) {
    const unit = unitOf(entry);
    try {
      await run(systemctl, ['start', '--no-block', '--no-ask-password', '--', unit], { env });
      console.error(`${entry.repository}#${entry.number}: started ${unit}`);
    } catch (error) {
      console.error(`${entry.repository}#${entry.number}: could not start ${unit}: ${errorMessage(error)}`);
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
