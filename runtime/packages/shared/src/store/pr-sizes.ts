import type { Connection } from './connection.ts';

export interface PullRequestSize {
  repository: string;
  number: number;
  headSha: string;
  baseSha: string;
  merged: boolean;
  closedAt: string;
  measuredAt: string;
  reviewableLines: number;
  lockfileGeneratedLines: number;
  testDataLines: number;
  movedLines: number;
  acceptanceCriteria: number | null;
}

type PullRequestSizeRow = {
  repository: string;
  number: number;
  head_sha: string;
  base_sha: string;
  merged: number;
  closed_at: string;
  measured_at: string;
  reviewable_lines: number;
  lockfile_generated_lines: number;
  test_data_lines: number;
  moved_lines: number;
  acceptance_criteria: number | null;
};

const sizeFromRow = (row: PullRequestSizeRow): PullRequestSize => ({
  repository: row.repository,
  number: row.number,
  headSha: row.head_sha,
  baseSha: row.base_sha,
  merged: row.merged === 1,
  closedAt: row.closed_at,
  measuredAt: row.measured_at,
  reviewableLines: row.reviewable_lines,
  lockfileGeneratedLines: row.lockfile_generated_lines,
  testDataLines: row.test_data_lines,
  movedLines: row.moved_lines,
  acceptanceCriteria: row.acceptance_criteria,
});

export class PullRequestSizes {
  readonly #db: Connection;

  constructor(db: Connection) {
    this.#db = db;
  }

  startOf(repository: string): string | null {
    const row = this.#db
      .prepare(`SELECT started_at FROM pull_request_size_starts WHERE repository = $repository`)
      .get({ repository }) as { started_at: string } | undefined;
    return row?.started_at ?? null;
  }

  recordStart(repository: string, startedAt: string): string {
    this.#db
      .prepare(
        `INSERT OR IGNORE INTO pull_request_size_starts (repository, started_at) VALUES ($repository, $started_at)`,
      )
      .run({ repository, started_at: startedAt });
    return this.startOf(repository) as string;
  }

  forgetStart(repository: string): void {
    this.#db.prepare(`DELETE FROM pull_request_size_starts WHERE repository = $repository`).run({ repository });
  }

  isRecorded(repository: string, number: number): boolean {
    return (
      this.#db
        .prepare(`SELECT 1 FROM pull_request_sizes WHERE repository = $repository AND number = $number`)
        .get({ repository, number }) !== undefined
    );
  }

  recordSize(size: PullRequestSize): void {
    this.#db
      .prepare(
        `INSERT OR IGNORE INTO pull_request_sizes (
          repository, number, head_sha, base_sha, merged, closed_at, measured_at,
          reviewable_lines, lockfile_generated_lines, moved_lines, test_data_lines, acceptance_criteria
        ) VALUES (
          $repository, $number, $head_sha, $base_sha, $merged, $closed_at, $measured_at,
          $reviewable_lines, $lockfile_generated_lines, $moved_lines, $test_data_lines, $acceptance_criteria
        )`,
      )
      .run({
        repository: size.repository,
        number: size.number,
        head_sha: size.headSha,
        base_sha: size.baseSha,
        merged: size.merged ? 1 : 0,
        closed_at: size.closedAt,
        measured_at: size.measuredAt,
        reviewable_lines: size.reviewableLines,
        lockfile_generated_lines: size.lockfileGeneratedLines,
        test_data_lines: size.testDataLines,
        moved_lines: size.movedLines,
        acceptance_criteria: size.acceptanceCriteria,
      });
  }

  sizes(): PullRequestSize[] {
    return (
      this.#db
        .prepare(`SELECT * FROM pull_request_sizes ORDER BY repository, number`)
        .all() as PullRequestSizeRow[]
    ).map(sizeFromRow);
  }
}
