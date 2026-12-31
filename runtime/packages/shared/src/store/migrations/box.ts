import type { Connection } from '../connection.ts';

export const migrateBox = (connection: Connection): void => {
  connection.exec(`
    CREATE TABLE IF NOT EXISTS box_samples (
      sampled_at TEXT PRIMARY KEY,
      workload_memory_bytes INTEGER NOT NULL,
      workload_memory_limit_bytes INTEGER
    )
  `);
};
