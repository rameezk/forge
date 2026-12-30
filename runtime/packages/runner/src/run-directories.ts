import { chmodSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage, type DispatchState, type Store } from '@forge/shared';
import type { DiskReading } from './disk.ts';

export interface CleanUp {
  store: Store;
  stateDir: string;
  disk: DiskReading;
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

const LOW_DISK = 0.15;
const ENOUGH_DISK = 0.2;

export const cleanUpRunDirectories = ({ store, stateDir, disk, now, log, remove = removeWhole }: CleanUp): boolean => {
  const at = now();
  const workloads = [
    ...store.workloads.listRunDispatches(at),
    ...store.workloads.listRevisions(at),
    ...store.workloads.listConflictResolutions(at),
  ];
  const runsInState = (wanted: DispatchState): Set<string | null> =>
    new Set(workloads.filter(({ state }) => state === wanted).map(({ runId }) => runId));
  const landed = runsInState('done');
  const unsettled = runsInState('running');
  for (const { runId, state } of store.diagnoses.listDiagnoses(at)) {
    if (state === 'running') unsettled.add(runId);
  }
  const diagnosing = (runId: string): boolean =>
    store.diagnoses.diagnosesOf(runId, now()).some(({ state }) => state === 'running');
  const freeShare = (): number => {
    const { space, inodes } = disk();
    return Math.min(space, inodes);
  };
  const workDirs = join(stateDir, 'work');
  const deletable = readdirSync(workDirs)
    .flatMap((runId) => {
      const endTime = store.runs.getRun(runId)?.endTime ?? null;
      return endTime === null || unsettled.has(runId) ? [] : [{ runId, endTime }];
    })
    .toSorted((a, b) => a.endTime.localeCompare(b.endTime));
  let cleaned = true;
  const deleteUnlessDiagnosing = (runId: string): void => {
    if (diagnosing(runId)) return;
    try {
      remove(join(workDirs, runId));
    } catch (error) {
      log(`could not delete the run directory of ${runId}: ${errorMessage(error)}`);
      cleaned = false;
    }
  };
  for (const { runId } of deletable) {
    if (landed.has(runId)) deleteUnlessDiagnosing(runId);
  }
  if (freeShare() >= LOW_DISK) return cleaned;
  for (const { runId } of deletable) {
    if (freeShare() >= ENOUGH_DISK) break;
    if (!landed.has(runId)) deleteUnlessDiagnosing(runId);
  }
  return cleaned;
};
