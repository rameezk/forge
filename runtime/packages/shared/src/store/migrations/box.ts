import type { Connection } from '../connection.ts';
import { addColumnsOnce } from './steps.ts';

const HAS_BOX_FIGURES = `
  SELECT 1 FROM pragma_table_info('box_samples') WHERE name = 'cpu_busy_share'
`;

const ADD_BOX_FIGURES = `
  ALTER TABLE box_samples ADD COLUMN cpu_busy_total INTEGER;
  ALTER TABLE box_samples ADD COLUMN cpu_time_total INTEGER;
  ALTER TABLE box_samples ADD COLUMN cpu_busy_share REAL;
  ALTER TABLE box_samples ADD COLUMN box_memory_bytes INTEGER;
  ALTER TABLE box_samples ADD COLUMN box_memory_total_bytes INTEGER;
  ALTER TABLE box_samples ADD COLUMN disk_space_free REAL;
  ALTER TABLE box_samples ADD COLUMN disk_inodes_free REAL;
`;

const HAS_CHART_FIGURES = `
  SELECT 1 FROM pragma_table_info('box_samples') WHERE name = 'nix_memory_bytes'
`;

const ADD_CHART_FIGURES = `
  ALTER TABLE box_samples ADD COLUMN nix_memory_bytes INTEGER;
  ALTER TABLE box_samples ADD COLUMN cpu_count INTEGER;
`;

const HAS_KILL_FIGURES = `
  SELECT 1 FROM pragma_table_info('box_samples') WHERE name = 'killed_commands'
`;

const ADD_KILL_FIGURES = `
  ALTER TABLE box_samples ADD COLUMN slice_kill_total INTEGER;
  ALTER TABLE box_samples ADD COLUMN slice_kill_counted_by TEXT;
  ALTER TABLE box_samples ADD COLUMN nix_kill_total INTEGER;
  ALTER TABLE box_samples ADD COLUMN nix_kill_counted_by TEXT;
  ALTER TABLE box_samples ADD COLUMN killed_commands INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE box_samples ADD COLUMN killed_builds INTEGER NOT NULL DEFAULT 0;
`;

export const migrateBox = (connection: Connection): void => {
  connection.exec(`
    CREATE TABLE IF NOT EXISTS box_samples (
      sampled_at TEXT PRIMARY KEY,
      workload_memory_bytes INTEGER NOT NULL,
      workload_memory_limit_bytes INTEGER
    )
  `);
  addColumnsOnce(connection, HAS_BOX_FIGURES, ADD_BOX_FIGURES);
  addColumnsOnce(connection, HAS_CHART_FIGURES, ADD_CHART_FIGURES);
  addColumnsOnce(connection, HAS_KILL_FIGURES, ADD_KILL_FIGURES);
};
