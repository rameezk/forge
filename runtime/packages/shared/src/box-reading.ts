import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface WorkloadMemory {
  usedBytes: number;
  limitBytes: number | null;
}

export interface CpuTotals {
  busy: number;
  total: number;
}

export interface BoxMemory {
  usedBytes: number;
  totalBytes: number;
}

export interface BoxFigures {
  workloadMemory: WorkloadMemory;
  memory: BoxMemory;
  cpuTotals: CpuTotals;
}

export type BoxReading = () => BoxFigures;
const WORKLOAD_SLICE = 'forge.slice/forge-workloads.slice';

const DROPPABLE = ['active_file', 'inactive_file'];

const cpuTotalsOf = (stat: string): CpuTotals => {
  const [user, nice, system, idle, iowait, irq, softirq, steal] = stat.split('\n', 1)[0]!.trim().split(/\s+/).slice(1).map(Number);
  const busy = user! + nice! + system! + irq! + softirq! + steal!;
  return { busy, total: busy + idle! + iowait! };
};

const boxMemoryOf = (meminfo: string): BoxMemory => {
  const bytesOf = (name: string): number => Number(new RegExp(`^${name}:\\s+(\\d+) kB$`, 'm').exec(meminfo)![1]) * 1024;
  const totalBytes = bytesOf('MemTotal');
  return { usedBytes: totalBytes - bytesOf('MemAvailable'), totalBytes };
};

export const boxReadingOf = (cgroupRoot = '/sys/fs/cgroup', procRoot = '/proc'): BoxReading => () => {
  const read = (name: string): string => readFileSync(join(cgroupRoot, WORKLOAD_SLICE, name), 'utf8').trim();
  const droppable = read('memory.stat')
    .split('\n')
    .map((line) => line.split(' '))
    .filter(([name]) => DROPPABLE.includes(name!))
    .reduce((total, [, bytes]) => total + Number(bytes), 0);
  const limit = read('memory.max');
  return {
    cpuTotals: cpuTotalsOf(readFileSync(join(procRoot, 'stat'), 'utf8')),
    memory: boxMemoryOf(readFileSync(join(procRoot, 'meminfo'), 'utf8')),
    workloadMemory: {
      usedBytes: Math.max(0, Number(read('memory.current')) - droppable),
      limitBytes: limit === 'max' ? null : Number(limit),
    },
  };
};
