import type { BoxFigures } from '../box-reading.ts';
import type { Connection } from './connection.ts';

export interface BoxSample extends BoxFigures {
  sampledAt: string;
}

type BoxSampleRow = {
  sampled_at: string;
  workload_memory_bytes: number;
  workload_memory_limit_bytes: number | null;
};

export class Box {
  readonly #db: Connection;

  constructor(db: Connection) {
    this.#db = db;
  }

  recordSample({ sampledAt, workloadMemory }: BoxSample): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO box_samples (sampled_at, workload_memory_bytes, workload_memory_limit_bytes)
        VALUES ($sampled_at, $used, $limit)`,
      )
      .run({ sampled_at: sampledAt, used: workloadMemory.usedBytes, limit: workloadMemory.limitBytes });
  }

  latestSample(): BoxSample | null {
    const row = this.#db.prepare(`SELECT * FROM box_samples ORDER BY sampled_at DESC LIMIT 1`).get() as BoxSampleRow | undefined;
    return row === undefined
      ? null
      : { sampledAt: row.sampled_at, workloadMemory: { usedBytes: row.workload_memory_bytes, limitBytes: row.workload_memory_limit_bytes } };
  }

  deleteSamplesBefore(time: string): void {
    this.#db.prepare(`DELETE FROM box_samples WHERE sampled_at < $time`).run({ time });
  }
}
