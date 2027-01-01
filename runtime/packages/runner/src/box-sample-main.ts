import { join } from 'node:path';
import { boxReadingOf, diskReadingOf, errorMessage, Store, type BoxReading, type BoxSample, type CpuTotals, type DiskReading, type KillTotal, type KillTotals } from '@forge/shared';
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

const killedSince = (earlier: KillTotal, later: KillTotal): number => later.total - (earlier.countedBy === later.countedBy ? earlier.total : 0);

const killedBetween = (earlier: KillTotals | null | undefined, later: KillTotals): Pick<BoxSample, 'killedCommands' | 'killedBuilds'> => {
  if (!earlier) return { killedCommands: 0, killedBuilds: 0 };
  const killedBuilds = killedSince(earlier.nix, later.nix);
  return { killedCommands: Math.max(0, killedSince(earlier.slice, later.slice) - killedBuilds), killedBuilds };
};

export const main = async (env: NodeJS.ProcessEnv, { reading = boxReadingOf(), disk, now = () => new Date().toISOString() }: BoxSampleSeams = {}): Promise<number> => {
  const store = Store.open(join(stateDirOf(env), 'forge.db'));
  try {
    const sampledAt = now();
    const { killTotals, ...figures } = reading();
    const previous = store.box.latestSample();
    store.box.recordSample({
      sampledAt,
      ...figures,
      cpu: busyShareBetween(previous?.cpuTotals, figures.cpuTotals),
      killTotals,
      ...killedBetween(previous?.killTotals, killTotals),
      disk: (disk ?? diskReadingOf(stateDirOf(env)))(),
    });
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
