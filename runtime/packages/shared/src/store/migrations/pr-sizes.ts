import type { Connection } from '../connection.ts';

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
    PRIMARY KEY (repository, number)
  ) STRICT;
`;

const CREATE_PULL_REQUEST_SIZE_STARTS = `
  CREATE TABLE IF NOT EXISTS pull_request_size_starts (
    repository TEXT PRIMARY KEY,
    started_at TEXT NOT NULL
  ) STRICT;
`;

export const migratePullRequestSizes = (connection: Connection): void => {
  connection.exec(CREATE_PULL_REQUEST_SIZES);
  connection.exec(CREATE_PULL_REQUEST_SIZE_STARTS);
};
