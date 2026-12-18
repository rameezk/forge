import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  errorMessage,
  type Fetch,
  type InstallationTokens,
  type PullRequestSizes,
  type Workloads,
} from '@forge/shared';
import { github } from './grading.ts';
import { measure } from './measure.ts';

const PAGE_SIZE = 100;

const MAX_PAGES = 30;

const GIT_TOKEN_VARIABLE = 'FORGE_PR_SIZE_GIT_TOKEN';

const CREDENTIAL_HELPER = `!f() { test "$1" = get || exit 0; printf 'username=x-access-token\\npassword=%s\\n' "$${GIT_TOKEN_VARIABLE}"; }; f`;

export type CloneUrl = (github: string) => string;

export const githubCloneUrl: CloneUrl = (repository) => `https://github.com/${repository}.git`;

export interface ClosedPullRequest {
  number: number;
  merged: boolean;
  closedAt: string;
  updatedAt: string;
  baseRef: string;
  mergeCommit: string | null;
}

interface ListedPullRequest {
  number: number;
  merged_at: string | null;
  merge_commit_sha: string | null;
  closed_at: string | null;
  updated_at: string;
  base: { ref: string };
}

export interface TrackPullRequestSizesOptions {
  sizes: PullRequestSizes;
  workloads: Pick<Workloads, 'ticketPullRequests'>;
  fetch: Fetch;
  tokens: InstallationTokens;
  repositories: Record<string, { github: string; track: boolean; testDataPaths: readonly string[] }>;
  stateDir: string;
  cloneUrl: CloneUrl;
  now: () => string;
  log: (line: string) => void;
}

const instant = (timestamp: string): number => Date.parse(timestamp);

const closedSince = async (
  { fetch }: TrackPullRequestSizesOptions,
  token: string,
  repository: string,
  since: string,
): Promise<ClosedPullRequest[]> => {
  const closed: ClosedPullRequest[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batch = (await github(
      fetch,
      token,
      `/repos/${repository}/pulls?state=closed&sort=updated&direction=desc&per_page=${PAGE_SIZE}&page=${page}`,
    )) as ListedPullRequest[];
    for (const pull of batch) {
      if (pull.closed_at !== null && instant(pull.closed_at) > instant(since)) {
        closed.push({
          number: pull.number,
          merged: pull.merged_at !== null,
          closedAt: pull.closed_at,
          updatedAt: pull.updated_at,
          baseRef: pull.base.ref,
          mergeCommit: pull.merge_commit_sha,
        });
      }
    }
    const last = batch.at(-1);
    if (batch.length < PAGE_SIZE || (last !== undefined && instant(last.updated_at) <= instant(since))) break;
  }
  return closed;
};

const GIT_TIMEOUT_MS = 10 * 60 * 1000;

const git = (directory: string, args: readonly string[], token?: string): string =>
  execFileSync('git', [...args], {
    cwd: directory,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }),
      ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
      GIT_TERMINAL_PROMPT: '0',
      ...(token === undefined
        ? {}
        : {
            GIT_CONFIG_COUNT: '2',
            GIT_CONFIG_KEY_0: 'credential.https://github.com.helper',
            GIT_CONFIG_VALUE_0: '',
            GIT_CONFIG_KEY_1: 'credential.https://github.com.helper',
            GIT_CONFIG_VALUE_1: CREDENTIAL_HELPER,
            [GIT_TOKEN_VARIABLE]: token,
          }),
    },
  }).trim();

const REPOSITORY_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const cloneOf = (stateDir: string, repository: string): string => {
  if (!REPOSITORY_NAME.test(repository) || repository.split('/').some((part) => part === '.' || part === '..')) {
    throw new Error(`${repository} is not an owner/name repository`);
  }
  const directory = join(stateDir, 'pr-size', ...repository.split('/'));
  mkdirSync(directory, { recursive: true });
  git(directory, ['init', '--bare', '-q']);
  return directory;
};

const FULL_SHA = /^[0-9a-f]{40}$/;

const mergeCommitOf = (pull: ClosedPullRequest): string => {
  if (pull.mergeCommit === null || !FULL_SHA.test(pull.mergeCommit)) {
    throw new Error('GitHub listed it merged without a usable merge commit');
  }
  return pull.mergeCommit;
};

const measureOne = (
  options: TrackPullRequestSizesOptions,
  name: string,
  repository: string,
  clone: string,
  token: string,
  pull: ClosedPullRequest,
  testDataPaths: readonly string[],
): void => {
  const url = options.cloneUrl(repository);
  git(
    clone,
    [
      'fetch',
      '--quiet',
      '--no-tags',
      url,
      `+refs/heads/${pull.baseRef}:refs/forge/base`,
      `+refs/pull/${pull.number}/head:refs/forge/head`,
    ],
    token,
  );
  const tip = git(clone, ['rev-parse', 'refs/forge/base']);
  const base = pull.merged ? git(clone, ['rev-parse', `${mergeCommitOf(pull)}^1`]) : tip;
  const head = git(clone, ['rev-parse', 'refs/forge/head']);
  const { reviewableLines, lockfileGeneratedLines, movedLines, testDataLines } = measure(clone, base, head, testDataPaths);
  options.sizes.recordSize({
    repository: name,
    number: pull.number,
    headSha: head,
    baseSha: git(clone, ['merge-base', base, head]),
    merged: pull.merged,
    closedAt: pull.closedAt,
    measuredAt: options.now(),
    reviewableLines,
    lockfileGeneratedLines,
    movedLines,
    testDataLines,
  });
};

export const trackPullRequestSizes = async (options: TrackPullRequestSizesOptions): Promise<boolean> => {
  let allMeasured = true;
  for (const [name, { github: repository, track, testDataPaths }] of Object.entries(options.repositories)) {
    if (!track) {
      options.sizes.forgetStart(name);
      continue;
    }
    const since = options.sizes.recordStart(name, options.now());
    try {
      const token = await options.tokens(repository, 'read');
      const ticketPullRequests = new Set(options.workloads.ticketPullRequests(name));
      const due = (await closedSince(options, token, repository, since)).filter(
        ({ number }) => ticketPullRequests.has(number) && !options.sizes.isRecorded(name, number),
      );
      if (due.length === 0) continue;
      const clone = cloneOf(options.stateDir, repository);
      for (const pull of due.toSorted((a, b) => a.number - b.number)) {
        try {
          measureOne(options, name, repository, clone, token, pull, testDataPaths);
        } catch (error) {
          allMeasured = false;
          options.log(`${name}#${pull.number}: could not measure its size: ${errorMessage(error)}`);
        }
      }
    } catch (error) {
      allMeasured = false;
      options.log(`${name}: could not look for closed pull requests: ${errorMessage(error)}`);
    }
  }
  return allMeasured;
};
