import type { BoxMemory, CpuTotals, WorkloadMemory } from '../box-reading.ts';
import type { DiskFree } from '../disk.ts';
import type { Connection } from './connection.ts';

export interface BoxSample {
  sampledAt: string;
  workloadMemory: WorkloadMemory;
  nixMemoryBytes: number | null;
  memory: BoxMemory | null;
  cpus: number | null;
  disk: DiskFree | null;
  cpuTotals: CpuTotals | null;
  cpu: number | null;
}

type BoxSampleRow = {
  sampled_at: string;
  workload_memory_bytes: number;
  workload_memory_limit_bytes: number | null;
  cpu_busy_total: number | null;
  cpu_time_total: number | null;
  cpu_busy_share: number | null;
  box_memory_bytes: number | null;
  box_memory_total_bytes: number | null;
  disk_space_free: number | null;
  disk_inodes_free: number | null;
  nix_memory_bytes: number | null;
  cpu_count: number | null;
};

const sampleOf = (row: BoxSampleRow): BoxSample => ({
  sampledAt: row.sampled_at,
  workloadMemory: { usedBytes: row.workload_memory_bytes, limitBytes: row.workload_memory_limit_bytes },
  cpuTotals: row.cpu_busy_total === null || row.cpu_time_total === null ? null : { busy: row.cpu_busy_total, total: row.cpu_time_total },
  cpu: row.cpu_busy_share,
  nixMemoryBytes: row.nix_memory_bytes,
  cpus: row.cpu_count,
  memory: row.box_memory_bytes === null || row.box_memory_total_bytes === null ? null : { usedBytes: row.box_memory_bytes, totalBytes: row.box_memory_total_bytes },
  disk: row.disk_space_free === null || row.disk_inodes_free === null ? null : { space: row.disk_space_free, inodes: row.disk_inodes_free },
});

export class Box {
  readonly #db: Connection;

  constructor(db: Connection) {
    this.#db = db;
  }

  recordSample({ sampledAt, workloadMemory, nixMemoryBytes, cpus, cpuTotals, cpu, memory, disk }: BoxSample): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO box_samples (sampled_at, workload_memory_bytes, workload_memory_limit_bytes, cpu_busy_total, cpu_time_total, cpu_busy_share, box_memory_bytes, box_memory_total_bytes, disk_space_free, disk_inodes_free, nix_memory_bytes, cpu_count)
        VALUES ($sampled_at, $used, $limit, $cpu_busy, $cpu_time, $cpu, $box_used, $box_total, $space_free, $inodes_free, $nix, $cpus)`,
      )
      .run({
        sampled_at: sampledAt,
        used: workloadMemory.usedBytes,
        limit: workloadMemory.limitBytes,
        cpu_busy: cpuTotals?.busy ?? null,
        cpu_time: cpuTotals?.total ?? null,
        cpu,
        box_used: memory?.usedBytes ?? null,
        box_total: memory?.totalBytes ?? null,
        space_free: disk?.space ?? null,
        inodes_free: disk?.inodes ?? null,
        nix: nixMemoryBytes,
        cpus,
      });
  }

  latestSample(): BoxSample | null {
    const row = this.#db.prepare(`SELECT * FROM box_samples ORDER BY sampled_at DESC LIMIT 1`).get() as BoxSampleRow | undefined;
    return row === undefined ? null : sampleOf(row);
  }

  samplesSince(time: string): BoxSample[] {
    const rows = this.#db.prepare(`SELECT * FROM box_samples WHERE sampled_at >= $time ORDER BY sampled_at`).all({ time }) as BoxSampleRow[];
    return rows.map(sampleOf);
  }

  deleteSamplesBefore(time: string): void {
    this.#db.prepare(`DELETE FROM box_samples WHERE sampled_at < $time`).run({ time });
  }
}
