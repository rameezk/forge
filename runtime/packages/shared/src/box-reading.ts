import { existsSync, readFileSync, statSync } from 'node:fs';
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

export interface KillTotal {
  total: number;
  countedBy: string | null;
}

export interface KillTotals {
  slice: KillTotal;
  nix: KillTotal;
}

export interface BoxFigures {
  workloadMemory: WorkloadMemory;
  nixMemoryBytes: number;
  memory: BoxMemory;
  cpus: number;
  cpuTotals: CpuTotals;
  killTotals: KillTotals;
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

type CgroupReader = (name: string) => string;

const cgroupReaderOf = (directory: string): CgroupReader => (name) => readFileSync(join(directory, name), 'utf8').trim();

const entriesOf = (stat: string): [string, number][] =>
  stat.split('\n').map((line) => {
    const [name, count] = line.split(' ');
    return [name!, Number(count)];
  });

const countOf = (stat: string, name: string): number => {
  const entry = entriesOf(stat).find(([key]) => key === name);
  if (entry === undefined) throw new Error(`the kernel reports no ${name}`);
  return entry[1];
};

const memoryInUseOf = (read: CgroupReader): number => {
  const droppable = entriesOf(read('memory.stat'))
    .filter(([name]) => DROPPABLE.includes(name))
    .reduce((total, [, bytes]) => total + bytes, 0);
  return Math.max(0, Number(read('memory.current')) - droppable);
};

const killedIn = (read: CgroupReader): number => countOf(read('memory.events'), 'oom_kill');

const killTotalOf = (cgroup: string, bootId: string): KillTotal => ({
  total: killedIn(cgroupReaderOf(cgroup)),
  countedBy: `${bootId}:${statSync(cgroup).ino}`,
});

const cpusOf = (stat: string): number => stat.match(/^cpu\d+ /gm)?.length ?? 0;

const heldByStarted = (cgroup: string): number => (existsSync(cgroup) ? memoryInUseOf(cgroupReaderOf(cgroup)) : 0);

export const boxReadingOf = (cgroupRoot = '/sys/fs/cgroup', procRoot = '/proc'): BoxReading => () => {
  const slice = join(cgroupRoot, WORKLOAD_SLICE);
  const read = cgroupReaderOf(slice);
  const limit = read('memory.max');
  const stat = readFileSync(join(procRoot, 'stat'), 'utf8');
  const bootId = readFileSync(join(procRoot, 'sys', 'kernel', 'random', 'boot_id'), 'utf8').trim();
  const daemon = join(slice, NIX_DAEMON);
  return {
    killTotals: {
      slice: killTotalOf(slice, bootId),
      nix: existsSync(daemon) ? killTotalOf(daemon, bootId) : { total: 0, countedBy: null },
    },
    cpuTotals: cpuTotalsOf(stat),
    cpus: cpusOf(stat),
    memory: boxMemoryOf(readFileSync(join(procRoot, 'meminfo'), 'utf8')),
    workloadMemory: {
      usedBytes: memoryInUseOf(read),
      limitBytes: limit === 'max' ? null : Number(limit),
    },
    nixMemoryBytes: heldByStarted(daemon),
  };
};

export interface WorkloadFigures {
  memoryBytes: number;
  cpuTimeUsec: number;
  killedCommands: number;
}

export type WorkloadReading = () => WorkloadFigures | null;

export const workloadReadingOf = (cgroupRoot = '/sys/fs/cgroup', procRoot = '/proc'): WorkloadReading => () => {
  const unit = /^0::\/(.*)$/m.exec(readFileSync(join(procRoot, 'self', 'cgroup'), 'utf8'))?.[1];
  if (unit === undefined || !unit.startsWith(`${WORKLOAD_SLICE}/`)) return null;
  const read = cgroupReaderOf(join(cgroupRoot, unit));
  return {
    memoryBytes: memoryInUseOf(read),
    cpuTimeUsec: countOf(read('cpu.stat'), 'usage_usec'),
    killedCommands: killedIn(read),
  };
};
