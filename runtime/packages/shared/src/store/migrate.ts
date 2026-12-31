import type { Connection } from './connection.ts';
import { migrateAutoMerge } from './migrations/auto-merge.ts';
import { migrateDiagnoses } from './migrations/diagnoses.ts';
import { migrateBox } from './migrations/box.ts';
import { Frontier } from './frontier.ts';
import { migrateGrades } from './migrations/grades.ts';
import { migratePullRequestSizes } from './migrations/pr-sizes.ts';
import { migrateRuns } from './migrations/runs.ts';
import { migrateUrgency } from './urgency.ts';
import { Workloads } from './workloads.ts';

interface ConcernMigration {
  readonly name: string;
  readonly migrate: (connection: Connection) => void;
}

export const CONCERNS: readonly ConcernMigration[] = [
  { name: 'runs', migrate: migrateRuns },
  { name: 'frontier', migrate: Frontier.migrate },
  { name: 'workloads', migrate: Workloads.migrate },
  { name: 'grades', migrate: migrateGrades },
  { name: 'urgency', migrate: migrateUrgency },
  { name: 'autoMerge', migrate: migrateAutoMerge },
  { name: 'diagnoses', migrate: migrateDiagnoses },
  { name: 'pullRequestSizes', migrate: migratePullRequestSizes },
  { name: 'box', migrate: migrateBox },
];

const useWriteAheadLog = (connection: Connection): void => {
  const { journal_mode } = connection.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
  if (journal_mode === 'wal') {
    return;
  }
  connection.exec('BEGIN IMMEDIATE');
  connection.exec('ROLLBACK');
  connection.exec('PRAGMA journal_mode = WAL');
};

export const migrate = (connection: Connection): void => {
  useWriteAheadLog(connection);
  for (const concern of CONCERNS) {
    concern.migrate(connection);
  }
};
