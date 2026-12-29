import { createHash } from 'node:crypto';

export const DEFAULT_HARNESS = 'pi';

export const DEFAULT_FINGERPRINT_PROVIDER = 'openrouter';

export interface ConfigFingerprint {
  provider?: string;
  harness?: string;
  model: string;
  reasoningEffort: string | null;
  harnessArgs: string[];
  harnessVersion: string | null;
  promptTemplate: string;
  systemPrompt: string | null;
  tools: string | null;
  skills: string | null;
  settings?: string;
  agents?: string;
  commands?: string;
  plugin?: string;
  instructions?: string | null;
}

export interface RunFingerprint {
  fingerprint: ConfigFingerprint;
  hash: string;
  forgeGitSha: string | null;
  baseCommit: string | null;
}

export const UNKNOWN_CONFIG = 'unknown config';

export const UNKNOWN_COHORT = 'unknown';

export const cohortHref = (hash: string | null): string => `/cohorts/${hash ?? UNKNOWN_COHORT}`;

const SHORT_PROMPT_HASH_LENGTH = 4;

const SHORT_COHORT_HASH_LENGTH = 8;

export const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const fields = value as Record<string, unknown>;
    return `{${Object.keys(fields)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(fields[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

export const canonicalHash = (value: unknown): string => sha256(canonical(value));

export const fingerprintHash = (fingerprint: ConfigFingerprint): string =>
  canonicalHash(fingerprint);

export const modelName = (model: string): string =>
  (model.split('/').pop() ?? model).replace(/^claude-/, '');

export const cohortLabel = (fingerprint: ConfigFingerprint | null, hash: string | null): string =>
  fingerprint === null || hash === null
    ? UNKNOWN_CONFIG
    : [
        fingerprint.harness ?? DEFAULT_HARNESS,
        modelName(fingerprint.model),
        fingerprint.reasoningEffort ?? 'default',
        `prompt#${fingerprint.promptTemplate.slice(0, SHORT_PROMPT_HASH_LENGTH)}`,
        hash.slice(0, SHORT_COHORT_HASH_LENGTH),
      ].join(' · ');
