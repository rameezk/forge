import { execFileSync } from 'node:child_process';
import { globToRegExp } from './protected-paths.ts';

const LOCKFILE_OR_GENERATED =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|go\.sum|[^/]*\.lock)$|\.min\.(js|css)$|\.generated\.|(^|\/)generated\/|\.pb\.go$|_pb2\.py$/;

export const isLockfileOrGenerated = (filename: string): boolean => LOCKFILE_OR_GENERATED.test(filename);

export const DEFAULT_TEST_DATA_PATHS: readonly string[] = [
  'fixtures/',
  '__fixtures__/',
  'testdata/',
  'cassettes/',
  '*.snap',
];

const testDataMatcher = (pattern: string): RegExp => {
  const directory = pattern.endsWith('/');
  const body = directory ? pattern.slice(0, -1) : pattern;
  const anchored = body.includes('/');
  return globToRegExp(`${anchored ? '' : '**/'}${body}${directory ? '/**' : ''}`);
};

const testDataClassifier = (testDataPaths: readonly string[]): ((filename: string) => boolean) => {
  const matchers = [...DEFAULT_TEST_DATA_PATHS, ...testDataPaths].map(testDataMatcher);
  return (filename) => matchers.some((matcher) => matcher.test(filename));
};

export const isTestData = (filename: string, testDataPaths: readonly string[]): boolean =>
  testDataClassifier(testDataPaths)(filename);

export interface SizeBreakdown {
  reviewableLines: number;
  lockfileGeneratedLines: number;
  movedLines: number;
  testDataLines: number;
}

const MAX_DIFF_BYTES = 256 * 1024 * 1024;

const DIFF_TIMEOUT_MS = 10 * 60 * 1000;

const MIN_MOVED_ALPHANUMERIC = 20;

const MAX_COMPARISONS = 20_000_000;

const git = (repository: string, args: string[]): string =>
  execFileSync('git', ['diff', '--no-ext-diff', '--no-textconv', '--find-renames', ...args], {
    cwd: repository,
    env: {
      ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }),
      ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
    },
    encoding: 'utf8',
    maxBuffer: MAX_DIFF_BYTES,
    timeout: DIFF_TIMEOUT_MS,
  });

interface ChangedFile {
  filename: string;
  changed: number;
}

const changedFiles = (repository: string, range: string): ChangedFile[] => {
  const fields = git(repository, ['--numstat', '-z', range]).split('\0');
  const files: ChangedFile[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const [added, deleted, path] = (fields[index] as string).split('\t');
    if (added === undefined || deleted === undefined || path === undefined) continue;
    const filename = path === '' ? (fields[index + 2] as string) : path;
    if (path === '') index += 2;
    files.push({ filename, changed: (added === '-' ? 0 : Number(added)) + (deleted === '-' ? 0 : Number(deleted)) });
  }
  return files;
};

interface ChangedLine {
  text: string;
  block: number;
}

interface Changes {
  removed: ChangedLine[];
  added: ChangedLine[];
}

const changedLines = (repository: string, range: string, include: boolean[]): Changes => {
  const changes: Changes = { removed: [], added: [] };
  let file = -1;
  let block = 0;
  let previous = ' ';
  let inHunk = false;
  for (const line of git(repository, ['-U0', '--no-color', range]).split('\n')) {
    if (line.startsWith('diff --git ')) {
      file += 1;
      inHunk = false;
      continue;
    }
    const marker = line[0];
    if (marker === '@' && line.startsWith('@@ ')) {
      inHunk = true;
      previous = ' ';
      continue;
    }
    if (!inHunk) continue;
    if (marker !== '+' && marker !== '-') continue;
    if (!include[file]) continue;
    if (marker !== previous) block += 1;
    previous = marker;
    (marker === '+' ? changes.added : changes.removed).push({ text: line.slice(1), block });
  }
  return changes;
};

const alphanumericCount = (text: string): number => text.replace(/[^\p{L}\p{N}]/gu, '').length;

const movedPairs = ({ removed, added }: Changes): number => {
  const candidates = new Map<string, number[]>();
  removed.forEach(({ text }, index) => {
    const known = candidates.get(text);
    if (known === undefined) candidates.set(text, [index]);
    else known.push(index);
  });
  const taken = new Set<number>();
  const matched = new Set<number>();
  let moved = 0;
  let comparisons = 0;
  for (let start = 0; start < added.length && comparisons < MAX_COMPARISONS; start += 1) {
    if (matched.has(start)) continue;
    let best = { length: 0, from: -1 };
    for (const from of candidates.get((added[start] as ChangedLine).text) ?? []) {
      comparisons += 1;
      if (comparisons >= MAX_COMPARISONS) break;
      if (taken.has(from)) continue;
      let length = 0;
      while (
        start + length < added.length &&
        from + length < removed.length &&
        !matched.has(start + length) &&
        !taken.has(from + length) &&
        (added[start + length] as ChangedLine).text === (removed[from + length] as ChangedLine).text &&
        (length === 0 ||
          ((added[start + length] as ChangedLine).block === (added[start] as ChangedLine).block &&
            (removed[from + length] as ChangedLine).block === (removed[from] as ChangedLine).block))
      ) {
        length += 1;
      }
      comparisons += length;
      if (length > best.length) best = { length, from };
    }
    if (best.length === 0) continue;
    let significant = 0;
    for (let offset = 0; offset < best.length; offset += 1) {
      significant += alphanumericCount((added[start + offset] as ChangedLine).text);
    }
    if (significant < MIN_MOVED_ALPHANUMERIC) continue;
    for (let offset = 0; offset < best.length; offset += 1) {
      matched.add(start + offset);
      taken.add(best.from + offset);
    }
    moved += best.length;
  }
  return moved;
};

export const measure = (
  repository: string,
  base: string,
  head: string,
  testDataPaths: readonly string[],
): SizeBreakdown => {
  const range = `${base}...${head}`;
  const files = changedFiles(repository, range);
  const isRecordedTestData = testDataClassifier(testDataPaths);
  const breakdown: SizeBreakdown = { reviewableLines: 0, lockfileGeneratedLines: 0, movedLines: 0, testDataLines: 0 };
  for (const { filename, changed } of files) {
    if (isLockfileOrGenerated(filename)) breakdown.lockfileGeneratedLines += changed;
    else if (isRecordedTestData(filename)) breakdown.testDataLines += changed;
    else breakdown.reviewableLines += changed;
  }
  if (breakdown.reviewableLines > 0) {
    const include = files.map(({ filename }) => !isLockfileOrGenerated(filename) && !isRecordedTestData(filename));
    breakdown.movedLines = movedPairs(changedLines(repository, range, include));
    breakdown.reviewableLines -= 2 * breakdown.movedLines;
  }
  return breakdown;
};
