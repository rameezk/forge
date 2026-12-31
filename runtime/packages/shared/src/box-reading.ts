import { existsSync, readFileSync } from 'node:fs';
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
  nixMemoryBytes: number;
  memory: BoxMemory;
  cpus: number;
  cpuTotals: CpuTotals;
}

export type BoxReading = () => BoxFigures;
const WORKLOAD_SLICE = 'forge.slice/forge-workloads.slice';

const NIX_DAEMON = 'nix-daemon.service';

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

const cpusOf = (stat: string): number => stat.match(/^cpu\d+ /gm)?.length ?? 0;

const heldBy = (cgroup: string): number => {
  const read = (name: string): string => readFileSync(join(cgroup, name), 'utf8');
  const droppable = read('memory.stat')
    .split('\n')
    .map((line) => line.split(' '))
    .filter(([name]) => DROPPABLE.includes(name!))
    .reduce((total, [, bytes]) => total + Number(bytes), 0);
  return Math.max(0, Number(read('memory.current')) - droppable);
};

const heldByStarted = (cgroup: string): number => (existsSync(cgroup) ? heldBy(cgroup) : 0);

export const boxReadingOf = (cgroupRoot = '/sys/fs/cgroup', procRoot = '/proc'): BoxReading => () => {
  const slice = join(cgroupRoot, WORKLOAD_SLICE);
  const limit = readFileSync(join(slice, 'memory.max'), 'utf8').trim();
  const stat = readFileSync(join(procRoot, 'stat'), 'utf8');
  return {
    cpuTotals: cpuTotalsOf(stat),
    cpus: cpusOf(stat),
    memory: boxMemoryOf(readFileSync(join(procRoot, 'meminfo'), 'utf8')),
    workloadMemory: { usedBytes: heldBy(slice), limitBytes: limit === 'max' ? null : Number(limit) },
    nixMemoryBytes: heldByStarted(join(slice, NIX_DAEMON)),
  };
};
