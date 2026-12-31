import type { Connection } from '../connection.ts';
import { addColumnsOnce, migrateWhenNeeded } from './steps.ts';

export const SNAPSHOT_TICKETS = `
  SELECT repository, number, title, parent_number, parent_title, parent_url FROM frontier_tickets
  UNION ALL
  SELECT repository, number, title, parent_number, parent_title, parent_url FROM frontier_closed
`;

const CREATE_FRONTIER = `
  CREATE TABLE IF NOT EXISTS frontier_repositories (
    repository   TEXT PRIMARY KEY,
    github       TEXT NOT NULL,
    polled_at    TEXT,
    last_error   TEXT,
    failed_at    TEXT,
    branch_rules TEXT,
    own_branch_rules TEXT,
    failing_since TEXT,
    branch_rules_since TEXT
  ) STRICT;

  CREATE TABLE IF NOT EXISTS frontier_tickets (
    repository    TEXT NOT NULL REFERENCES frontier_repositories (repository) ON DELETE CASCADE,
    number        INTEGER NOT NULL,
    title         TEXT NOT NULL,
    url           TEXT NOT NULL,
    parent_number INTEGER,
    parent_title  TEXT,
    parent_url    TEXT,
    created_at    TEXT NOT NULL,
    forge_ready   INTEGER NOT NULL,
    for_human     INTEGER NOT NULL,
    blocked       INTEGER NOT NULL,
    blocked_by    TEXT NOT NULL,
    version       TEXT NOT NULL DEFAULT '',
    awaiting_redispatch INTEGER NOT NULL DEFAULT 0,
    assignees     TEXT NOT NULL DEFAULT '[]',
    unreadable_blockers INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (repository, number)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS frontier_closed (
    repository    TEXT NOT NULL REFERENCES frontier_repositories (repository) ON DELETE CASCADE,
    number        INTEGER NOT NULL,
    title         TEXT NOT NULL,
    url           TEXT NOT NULL,
    parent_number INTEGER,
    parent_title  TEXT,
    parent_url    TEXT,
    created_at    TEXT NOT NULL,
    closed_at     TEXT NOT NULL,
    for_human     INTEGER NOT NULL,
    PRIMARY KEY (repository, number)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS frontier_requests (
    repository TEXT NOT NULL REFERENCES frontier_repositories (repository) ON DELETE CASCADE,
    number     INTEGER NOT NULL,
    title      TEXT NOT NULL,
    url        TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (repository, number)
  ) STRICT;
`;

const CREATE_REVIEWER_APP_CHECKS = `
  CREATE TABLE IF NOT EXISTS reviewer_app_checks (
    repository TEXT PRIMARY KEY,
    failures   TEXT NOT NULL,
    checked_at TEXT NOT NULL
  ) STRICT;
`;

const HAS_OUTDATED_FRONTIER = `
  SELECT 1 FROM sqlite_master
  WHERE (
    type = 'table' AND name = 'frontier_repositories'
    AND NOT EXISTS (
      SELECT 1 FROM pragma_table_info('frontier_repositories') WHERE name = 'own_branch_rules'
    )
  ) OR (
    type = 'table' AND name = 'frontier_tickets'
    AND NOT EXISTS (
      SELECT 1 FROM pragma_table_info('frontier_tickets') WHERE name = 'version'
    )
  ) OR (
    type = 'table' AND name = 'frontier_tickets'
    AND NOT EXISTS (
      SELECT 1 FROM pragma_table_info('frontier_tickets') WHERE name = 'awaiting_redispatch'
    )
  ) OR (
    type = 'table' AND name = 'frontier_tickets'
    AND NOT EXISTS (
      SELECT 1 FROM pragma_table_info('frontier_tickets') WHERE name = 'assignees'
    )
  )
`;

const HAS_START_TIMES = `
  SELECT 1 FROM pragma_table_info('frontier_repositories') WHERE name = 'branch_rules_since'
`;

const ADD_START_TIMES = `
  ALTER TABLE frontier_repositories ADD COLUMN failing_since TEXT;
  ALTER TABLE frontier_repositories ADD COLUMN branch_rules_since TEXT;
`;

const HAS_UNREADABLE_BLOCKERS = `
  SELECT 1 FROM pragma_table_info('frontier_tickets') WHERE name = 'unreadable_blockers'
`;

const ADD_UNREADABLE_BLOCKERS = `
  ALTER TABLE frontier_tickets ADD COLUMN unreadable_blockers INTEGER NOT NULL DEFAULT 0;
`;

const DROP_FRONTIER = `
  DROP TABLE frontier_tickets;
  DROP TABLE frontier_repositories;
`;

const HAS_BARE_BLOCKER_NUMBERS = `
  SELECT 1 FROM frontier_tickets, json_each(frontier_tickets.blocked_by) AS blocker WHERE blocker.type = 'integer'
`;

const CLEAR_BARE_BLOCKER_NUMBERS = `
  UPDATE frontier_tickets SET blocked_by = '[]'
  WHERE EXISTS (SELECT 1 FROM json_each(frontier_tickets.blocked_by) AS blocker WHERE blocker.type = 'integer')
`;

export const migrateFrontier = (connection: Connection): void => {
  migrateWhenNeeded(connection, HAS_OUTDATED_FRONTIER, `${DROP_FRONTIER}${CREATE_FRONTIER}`);
  connection.exec(CREATE_FRONTIER);
  addColumnsOnce(connection, HAS_START_TIMES, ADD_START_TIMES);
  addColumnsOnce(connection, HAS_UNREADABLE_BLOCKERS, ADD_UNREADABLE_BLOCKERS);
  migrateWhenNeeded(connection, HAS_BARE_BLOCKER_NUMBERS, CLEAR_BARE_BLOCKER_NUMBERS);
  connection.exec(CREATE_REVIEWER_APP_CHECKS);
};
