import { chmodSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage, type Store } from '@forge/shared';

export interface CleanUp {
  store: Store;
  stateDir: string;
  now: () => string;
  log: (line: string) => void;
  remove?: ((directory: string) => void) | undefined;
}

const makeWritable = (directory: string): void => {
  chmodSync(directory, lstatSync(directory).mode | 0o700);
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) makeWritable(join(directory, entry.name));
  }
};

const removeWhole = (directory: string): void => {
  const remove = (): void => rmSync(directory, { recursive: true, force: true });
  try {
    remove();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EACCES') throw error;
    makeWritable(directory);
    remove();
  }
};

export const cleanUpRunDirectories = ({ store, stateDir, now, log, remove = removeWhole }: CleanUp): boolean => {
  const at = now();
  const landed = new Set(
    [
      ...store.workloads.listRunDispatches(at),
      ...store.workloads.listRevisions(at),
      ...store.workloads.listConflictResolutions(at),
    ]
      .filter(({ state }) => state === 'done')
      .map(({ runId }) => runId),
  );
  const diagnosing = new Set(
    store.diagnoses
      .listDiagnoses(at)
      .filter(({ state }) => state === 'running')
      .map(({ failedRunId }) => failedRunId),
  );
  const workDirs = join(stateDir, 'work');
  let cleaned = true;
  for (const runId of readdirSync(workDirs)) {
    if (!landed.has(runId) || diagnosing.has(runId) || (store.runs.getRun(runId)?.endTime ?? null) === null) continue;
    try {
      remove(join(workDirs, runId));
    } catch (error) {
      log(`could not delete the run directory of ${runId}: ${errorMessage(error)}`);
      cleaned = false;
    }
  }
  return cleaned;
};
