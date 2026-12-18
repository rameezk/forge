import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../src/index.ts';

test('given a store whose recorded sizes predate test data counting, when it is opened, then those rows read zero lines of test data and new rows keep theirs', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'forge-store-')), 'forge.db');
  const size = (number: number, testDataLines: number) => ({
    repository: 'forge',
    number,
    headSha: `head${number}`,
    baseSha: 'base',
    merged: true,
    closedAt: '2026-12-03T00:00:00Z',
    measuredAt: '2026-12-04T00:00:00Z',
    reviewableLines: 10,
    lockfileGeneratedLines: 2,
    movedLines: 0,
    testDataLines,
    acceptanceCriteria: null,
  });
  const first = Store.open(path);
  first.pullRequestSizes.recordSize(size(1, 0));
  first.close();
  const old = new DatabaseSync(path);
  old.exec('ALTER TABLE pull_request_sizes DROP COLUMN test_data_lines');
  old.close();

  const store = Store.open(path);
  try {
    store.pullRequestSizes.recordSize(size(2, 300));
    assert.deepEqual(
      store.pullRequestSizes.sizes().map(({ number, testDataLines }) => ({ number, testDataLines })),
      [
        { number: 1, testDataLines: 0 },
        { number: 2, testDataLines: 300 },
      ],
    );
  } finally {
    store.close();
  }
});

test('given a store whose recorded sizes predate the acceptance-criteria count, when it is opened, then those rows read no count and new rows keep theirs', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'forge-store-')), 'forge.db');
  const size = (number: number, acceptanceCriteria: number | null) => ({
    repository: 'forge',
    number,
    headSha: `head${number}`,
    baseSha: 'base',
    merged: true,
    closedAt: '2026-12-03T00:00:00Z',
    measuredAt: '2026-12-04T00:00:00Z',
    reviewableLines: 10,
    lockfileGeneratedLines: 2,
    movedLines: 0,
    testDataLines: 0,
    acceptanceCriteria,
  });
  const first = Store.open(path);
  first.pullRequestSizes.recordSize(size(1, null));
  first.close();
  const old = new DatabaseSync(path);
  old.exec('ALTER TABLE pull_request_sizes DROP COLUMN acceptance_criteria');
  old.close();

  const store = Store.open(path);
  try {
    store.pullRequestSizes.recordSize(size(2, 4));
    assert.deepEqual(
      store.pullRequestSizes.sizes().map(({ number, acceptanceCriteria }) => ({ number, acceptanceCriteria })),
      [
        { number: 1, acceptanceCriteria: null },
        { number: 2, acceptanceCriteria: 4 },
      ],
    );
  } finally {
    store.close();
  }
});
