import type { Connection } from '../connection.ts';
import { addColumnsOnce } from './steps.ts';

const CREATE_PULL_REQUEST_SIZES = `
  CREATE TABLE IF NOT EXISTS pull_request_sizes (
    repository               TEXT NOT NULL,
    number                   INTEGER NOT NULL,
    head_sha                 TEXT NOT NULL,
    base_sha                 TEXT NOT NULL,
    merged                   INTEGER NOT NULL,
    closed_at                TEXT NOT NULL,
    measured_at              TEXT NOT NULL,
    reviewable_lines         INTEGER NOT NULL,
    lockfile_generated_lines INTEGER NOT NULL,
    moved_lines              INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (repository, number)
  ) STRICT;
`;

const CREATE_PULL_REQUEST_SIZE_STARTS = `
  CREATE TABLE IF NOT EXISTS pull_request_size_starts (
    repository TEXT PRIMARY KEY,
    started_at TEXT NOT NULL
  ) STRICT;
`;

const HAS_MOVED_LINES = `
  SELECT 1 FROM pragma_table_info('pull_request_sizes') WHERE name = 'moved_lines'
`;

const ADD_MOVED_LINES = `
  ALTER TABLE pull_request_sizes ADD COLUMN moved_lines INTEGER NOT NULL DEFAULT 0;
`;

const HAS_TEST_DATA_LINES = `
  SELECT 1 FROM pragma_table_info('pull_request_sizes') WHERE name = 'test_data_lines'
`;

const ADD_TEST_DATA_LINES = `
  ALTER TABLE pull_request_sizes ADD COLUMN test_data_lines INTEGER NOT NULL DEFAULT 0;
`;

const HAS_ACCEPTANCE_CRITERIA = `
  SELECT 1 FROM pragma_table_info('pull_request_sizes') WHERE name = 'acceptance_criteria'
`;

const ADD_ACCEPTANCE_CRITERIA = `
  ALTER TABLE pull_request_sizes ADD COLUMN acceptance_criteria INTEGER;
`;

export const migratePullRequestSizes = (connection: Connection): void => {
  connection.exec(CREATE_PULL_REQUEST_SIZES);
  addColumnsOnce(connection, HAS_MOVED_LINES, ADD_MOVED_LINES);
  connection.exec(CREATE_PULL_REQUEST_SIZE_STARTS);
  addColumnsOnce(connection, HAS_TEST_DATA_LINES, ADD_TEST_DATA_LINES);
  addColumnsOnce(connection, HAS_ACCEPTANCE_CRITERIA, ADD_ACCEPTANCE_CRITERIA);
};
