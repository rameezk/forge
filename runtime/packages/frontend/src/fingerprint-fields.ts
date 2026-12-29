import { DEFAULT_FINGERPRINT_PROVIDER, DEFAULT_HARNESS, type ConfigFingerprint } from '@forge/shared';

export const FINGERPRINT_FIELDS: { key: string; label: string; startsStep?: true; valueOf: (fingerprint: ConfigFingerprint) => string }[] = [
  { key: 'harness', label: 'Harness', startsStep: true, valueOf: ({ harness }) => harness ?? DEFAULT_HARNESS },
  { key: 'provider', label: 'Provider', startsStep: true, valueOf: ({ provider }) => provider ?? DEFAULT_FINGERPRINT_PROVIDER },
  { key: 'model', label: 'Model', startsStep: true, valueOf: ({ model }) => model },
  { key: 'reasoning-effort', label: 'Reasoning effort', startsStep: true, valueOf: ({ reasoningEffort }) => reasoningEffort ?? 'default' },
  { key: 'harness-args', label: 'Harness extra args', valueOf: ({ harnessArgs }) => (harnessArgs.length === 0 ? 'none' : harnessArgs.join(' ')) },
  { key: 'harness-version', label: 'Harness version', valueOf: ({ harnessVersion }) => harnessVersion ?? 'unknown' },
  { key: 'prompt-template', label: 'Prompt template', valueOf: ({ promptTemplate }) => promptTemplate },
  { key: 'system-prompt', label: 'System prompt', valueOf: ({ systemPrompt }) => systemPrompt ?? 'not recorded' },
  { key: 'tools', label: 'Tool definitions', valueOf: ({ tools }) => tools ?? 'not recorded' },
  { key: 'skills', label: 'Skill files', valueOf: ({ skills }) => skills ?? 'not recorded' },
  { key: 'settings', label: 'Forge settings', valueOf: ({ settings }) => settings ?? 'none' },
  { key: 'agents', label: 'Agents', valueOf: ({ agents }) => agents ?? 'none' },
  { key: 'commands', label: 'Commands', valueOf: ({ commands }) => commands ?? 'none' },
  { key: 'plugin', label: 'Plugin directory', valueOf: ({ plugin }) => plugin ?? 'none' },
  { key: 'instructions', label: 'Repository instructions', valueOf: ({ instructions }) => (instructions === undefined ? 'not recorded' : (instructions ?? 'no instructions file')) },
];

export const smallerChanges = (before: ConfigFingerprint, after: ConfigFingerprint): string[] =>
  FINGERPRINT_FIELDS.filter(({ startsStep, valueOf }) => startsStep !== true && valueOf(before) !== valueOf(after)).map(({ label }) => label);
