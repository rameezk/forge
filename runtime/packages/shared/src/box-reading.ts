import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface WorkloadMemory {
  usedBytes: number;
  limitBytes: number | null;
}

export interface BoxFigures {
  workloadMemory: WorkloadMemory;
}

export type BoxReading = () => BoxFigures;
const WORKLOAD_SLICE = 'forge.slice/forge-workloads.slice';

const DROPPABLE = ['active_file', 'inactive_file'];

export const boxReadingOf = (cgroupRoot = '/sys/fs/cgroup'): BoxReading => () => {
  const read = (name: string): string => readFileSync(join(cgroupRoot, WORKLOAD_SLICE, name), 'utf8').trim();
  const droppable = read('memory.stat')
    .split('\n')
    .map((line) => line.split(' '))
    .filter(([name]) => DROPPABLE.includes(name!))
    .reduce((total, [, bytes]) => total + Number(bytes), 0);
  const limit = read('memory.max');
  return {
    workloadMemory: {
      usedBytes: Math.max(0, Number(read('memory.current')) - droppable),
      limitBytes: limit === 'max' ? null : Number(limit),
    },
  };
};
