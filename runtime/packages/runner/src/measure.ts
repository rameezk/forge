import { execFileSync } from 'node:child_process';

const LOCKFILE_OR_GENERATED =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|go\.sum|[^/]*\.lock)$|\.min\.(js|css)$|\.generated\.|(^|\/)generated\/|\.pb\.go$|_pb2\.py$/;

export const isLockfileOrGenerated = (filename: string): boolean => LOCKFILE_OR_GENERATED.test(filename);

export interface SizeBreakdown {
  reviewableLines: number;
  lockfileGeneratedLines: number;
}

const MAX_DIFF_BYTES = 256 * 1024 * 1024;

const DIFF_TIMEOUT_MS = 10 * 60 * 1000;

const numstat = (repository: string, base: string, head: string): string[] =>
  execFileSync('git', ['diff', '--numstat', '-z', '--find-renames', '--no-ext-diff', '--no-textconv', `${base}...${head}`], {
    cwd: repository,
    env: {
      ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }),
      ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
    },
    encoding: 'utf8',
    maxBuffer: MAX_DIFF_BYTES,
    timeout: DIFF_TIMEOUT_MS,
  }).split('\0');

export const measure = (repository: string, base: string, head: string): SizeBreakdown => {
  const fields = numstat(repository, base, head);
  const breakdown: SizeBreakdown = { reviewableLines: 0, lockfileGeneratedLines: 0 };
  for (let index = 0; index < fields.length; index += 1) {
    const [added, deleted, path] = (fields[index] as string).split('\t');
    if (added === undefined || deleted === undefined || path === undefined) continue;
    const filename = path === '' ? (fields[index + 2] as string) : path;
    if (path === '') index += 2;
    const changed = (added === '-' ? 0 : Number(added)) + (deleted === '-' ? 0 : Number(deleted));
    if (isLockfileOrGenerated(filename)) breakdown.lockfileGeneratedLines += changed;
    else breakdown.reviewableLines += changed;
  }
  return breakdown;
};
