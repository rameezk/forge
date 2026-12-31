import type { Connection } from '../connection.ts';
import { addColumnsOnce } from './steps.ts';

const HAS_CPU = `
  SELECT 1 FROM pragma_table_info('box_samples') WHERE name = 'cpu_busy_share'
`;

const ADD_CPU = `
  ALTER TABLE box_samples ADD COLUMN cpu_busy_total INTEGER;
  ALTER TABLE box_samples ADD COLUMN cpu_time_total INTEGER;
  ALTER TABLE box_samples ADD COLUMN cpu_busy_share REAL;
`;

const HAS_BOX_MEMORY_AND_DISK = `
  SELECT 1 FROM pragma_table_info('box_samples') WHERE name = 'box_memory_bytes'
`;

const ADD_BOX_MEMORY_AND_DISK = `
  ALTER TABLE box_samples ADD COLUMN box_memory_bytes INTEGER;
  ALTER TABLE box_samples ADD COLUMN box_memory_total_bytes INTEGER;
  ALTER TABLE box_samples ADD COLUMN disk_space_free REAL;
  ALTER TABLE box_samples ADD COLUMN disk_inodes_free REAL;
`;

export const migrateBox = (connection: Connection): void => {
  connection.exec(`
    CREATE TABLE IF NOT EXISTS box_samples (
      sampled_at TEXT PRIMARY KEY,
      workload_memory_bytes INTEGER NOT NULL,
      workload_memory_limit_bytes INTEGER
    )
  `);
  addColumnsOnce(connection, HAS_CPU, ADD_CPU);
  addColumnsOnce(connection, HAS_BOX_MEMORY_AND_DISK, ADD_BOX_MEMORY_AND_DISK);
};
