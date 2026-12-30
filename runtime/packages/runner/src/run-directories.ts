import { chmodSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { errorMessage, type DispatchState, type Store } from '@forge/shared';
import { freeShareOf, type DiskReading } from './disk.ts';

export interface CleanUp {
  store: Store;
  stateDir: string;
  disk: DiskReading;
  now: () => string;
  log: (line: string) => void;
  remove?: ((directory: string) => void) | undefined;
}

const makeWritable = (directory: Buffer): void => {
  chmodSync(directory, lstatSync(directory).mode | 0o700);
  for (const entry of readdirSync(directory, { encoding: 'buffer', withFileTypes: true })) {
    if (entry.isDirectory()) makeWritable(Buffer.concat([directory, Buffer.from(sep), entry.name]));
  }
};

const removeWhole = (directory: string): void => {
  const remove = (): void => rmSync(directory, { recursive: true, force: true });
  try {
    remove();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EACCES') throw error;
    makeWritable(Buffer.from(directory));
    remove();
  }
};

const LOW_DISK = 0.15;
const ENOUGH_DISK = 0.2;
const KEPT_MS = 14 * 24 * 60 * 60 * 1000;

export const cleanUpRunDirectories = ({ store, stateDir, disk, now, log, remove = removeWhole }: CleanUp): boolean => {
  const at = now();
  const keptSince = new Date(Date.parse(at) - KEPT_MS).toISOString();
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
  const workDirs = join(stateDir, 'work');
  const directories = readdirSync(workDirs).map((runId) => ({ runId, run: store.runs.getRun(runId) }));
  const deletable = directories
    .flatMap(({ runId, run }) => {
      const endTime = run?.endTime ?? null;
      return endTime === null || unsettled.has(runId) ? [] : [{ runId, endTime }];
    })
    .toSorted((a, b) => a.endTime.localeCompare(b.endTime));
  let cleaned = true;
  const reportingFailure = (runId: string, action: () => void): void => {
    try {
      action();
    } catch (error) {
      log(`could not delete the run directory of ${runId}: ${errorMessage(error)}`);
      cleaned = false;
    }
  };
  const deleteUnlessDiagnosing = (runId: string): void => {
    if (!diagnosing(runId)) reportingFailure(runId, () => remove(join(workDirs, runId)));
  };
  for (const { runId, run } of directories) {
    if (run !== undefined) continue;
    reportingFailure(runId, () => {
      const directory = join(workDirs, runId);
      if (lstatSync(directory).mtime.toISOString() < keptSince) remove(directory);
    });
  }
  const due = ({ runId, endTime }: { runId: string; endTime: string }): boolean =>
    landed.has(runId) || endTime < keptSince;
  for (const run of deletable) {
    if (due(run)) deleteUnlessDiagnosing(run.runId);
  }
  if (freeShareOf(disk) >= LOW_DISK) return cleaned;
  for (const run of deletable) {
    if (freeShareOf(disk) >= ENOUGH_DISK) break;
    if (!due(run)) deleteUnlessDiagnosing(run.runId);
  }
  return cleaned;
};
