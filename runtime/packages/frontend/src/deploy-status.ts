import { readFileSync } from 'node:fs';

export interface DeployStatus {
  running: string | null;
  head: string | null;
  error: string | null;
  errorSince: string | null;
  bumpError: string | null;
  bumpErrorSince: string | null;
  forge: string | null;
  upstream: string | null;
  upstreamHead: string | null;
  behind: number | null;
}

const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

const COMMIT = /^[0-9a-f]{7,64}$/;

const REPOSITORY = /^(?!\.{1,2}\/)(?!.*\/\.{1,2}$)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const matching = (value: unknown, pattern: RegExp): string | null => (typeof value === 'string' && pattern.test(value) ? value : null);

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const timestamp = (value: unknown): string | null => {
  if (typeof value !== 'string' || !TIMESTAMP.test(value)) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

const count = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);

export const parseDeployStatus = (text: string): DeployStatus | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  return {
    running: textOrNull(record.running),
    head: textOrNull(record.head),
    error: textOrNull(record.error),
    errorSince: timestamp(record.errorSince),
    bumpError: textOrNull(record.bumpError),
    bumpErrorSince: timestamp(record.bumpErrorSince),
    forge: matching(record.forge, COMMIT),
    upstream: matching(record.upstream, REPOSITORY),
    upstreamHead: matching(record.upstreamHead, COMMIT),
    behind: count(record.behind),
  };
};

export const readDeployStatus = (path: string): DeployStatus | null => {
  try {
    return parseDeployStatus(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

export const shortCommit = (commit: string): string => commit.slice(0, 7);

export const isLatest = ({ forge, upstreamHead, behind }: DeployStatus): boolean => behind === 0 || (forge !== null && forge === upstreamHead);

export const forgeCommitHref = (deploy: DeployStatus): string | null => {
  const { forge, upstream, upstreamHead, behind } = deploy;
  if (forge === null || upstream === null) return null;
  if (isLatest(deploy)) return `https://github.com/${upstream}/commit/${forge}`;
  return upstreamHead === null || behind === null ? null : `https://github.com/${upstream}/compare/${forge}...${upstreamHead}`;
};
