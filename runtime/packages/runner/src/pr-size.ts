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
}

interface ListedPullRequest {
  number: number;
  merged_at: string | null;
  closed_at: string | null;
  updated_at: string;
  base: { ref: string };
}

export interface TrackPullRequestSizesOptions {
  sizes: PullRequestSizes;
  workloads: Pick<Workloads, 'ticketPullRequests'>;
  fetch: Fetch;
  tokens: InstallationTokens;
  repositories: Record<string, { github: string; track: boolean }>;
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
        });
      }
    }
    const last = batch.at(-1);
    if (batch.length < PAGE_SIZE || (last !== undefined && instant(last.updated_at) <= instant(since))) break;
  }
  return closed;
};

const git = (directory: string, args: readonly string[], token: string): string =>
  execFileSync('git', [...args], {
    cwd: directory,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'credential.https://github.com.helper',
      GIT_CONFIG_VALUE_0: '',
      GIT_CONFIG_KEY_1: 'credential.https://github.com.helper',
      GIT_CONFIG_VALUE_1: CREDENTIAL_HELPER,
      [GIT_TOKEN_VARIABLE]: token,
    },
  }).trim();

const cloneOf = (stateDir: string, repository: string): string => {
  const directory = join(stateDir, 'pr-size', ...repository.split('/'));
  mkdirSync(directory, { recursive: true });
  git(directory, ['init', '--bare', '-q'], '');
  return directory;
};

const measureOne = (
  options: TrackPullRequestSizesOptions,
  name: string,
  repository: string,
  clone: string,
  token: string,
  pull: ClosedPullRequest,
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
  const base = git(clone, ['rev-parse', 'refs/forge/base'], token);
  const head = git(clone, ['rev-parse', 'refs/forge/head'], token);
  const { reviewableLines, lockfileGeneratedLines } = measure(clone, base, head);
  options.sizes.recordSize({
    repository: name,
    number: pull.number,
    headSha: head,
    baseSha: git(clone, ['merge-base', base, head], token),
    merged: pull.merged,
    closedAt: pull.closedAt,
    measuredAt: options.now(),
    reviewableLines,
    lockfileGeneratedLines,
  });
};

export const trackPullRequestSizes = async (options: TrackPullRequestSizesOptions): Promise<boolean> => {
  let allMeasured = true;
  for (const [name, { github: repository, track }] of Object.entries(options.repositories)) {
    if (!track) {
      options.sizes.forgetStart(name);
      continue;
    }
    options.sizes.recordStart(name, options.now());
    const since = options.sizes.startOf(name) as string;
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
          measureOne(options, name, repository, clone, token, pull);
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
