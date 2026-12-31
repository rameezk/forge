import { join } from 'node:path';
import { boxReadingOf, diskReadingOf, errorMessage, Store, type BoxReading, type CpuTotals, type DiskReading } from '@forge/shared';
import { stateDirOf } from './workload.ts';

export interface BoxSampleSeams {
  reading?: BoxReading;
  disk?: DiskReading;
  now?: () => string;
}

const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;

const busyShareBetween = (earlier: CpuTotals | null | undefined, later: CpuTotals): number | null => {
  if (!earlier) return null;
  const busy = later.busy - earlier.busy;
  const total = later.total - earlier.total;
  return total > 0 && busy >= 0 ? Math.min(1, busy / total) : null;
};

export const main = async (env: NodeJS.ProcessEnv, { reading = boxReadingOf(), disk, now = () => new Date().toISOString() }: BoxSampleSeams = {}): Promise<number> => {
  const store = Store.open(join(stateDirOf(env), 'forge.db'));
  try {
    const sampledAt = now();
    const figures = reading();
    const cpu = busyShareBetween(store.box.latestSample()?.cpuTotals, figures.cpuTotals);
    store.box.recordSample({ sampledAt, ...figures, cpu, disk: (disk ?? diskReadingOf(stateDirOf(env)))() });
    store.box.deleteSamplesBefore(new Date(Date.parse(sampledAt) - KEPT_FOR_MS).toISOString());
    return 0;
  } finally {
    store.close();
  }
};

if (import.meta.filename === process.argv[1]) {
  main(process.env)
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(errorMessage(error));
      process.exit(1);
    });
}
