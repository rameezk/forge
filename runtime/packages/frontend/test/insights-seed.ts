import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprintHash, Store } from '@forge/shared';
import type { ConfigFingerprint, DiagnosisCategory, PullRequestState, RunRecord } from '@forge/shared';
import { createApp, FileTranscriptSource, type AppOptions } from '../src/index.ts';

export const onCostTab = (query: string): string => `${query === '' ? '?' : `${query}&`}tab=cost`;

export const SONNET: ConfigFingerprint = {
  model: 'anthropic/claude-sonnet-5.5',
  reasoningEffort: 'high',
  harnessArgs: [],
  harnessVersion: '1.0.0',
  promptTemplate: '3fa2c9d1',
  systemPrompt: 's',
  tools: 't',
  skills: 'k',
};

export const GLM: ConfigFingerprint = {
  ...SONNET,
  model: 'z-ai/glm-5',
  reasoningEffort: null,
  promptTemplate: '9b1e77aa',
};

export interface Seed {
  id: string;
  fingerprint?: ConfigFingerprint;
  worker?: string;
  repository?: string;
  dispatched?: boolean;
  kind?: 'dispatch' | 'revision' | 'conflict-resolution';
  failed?: boolean;
  running?: boolean;
  start?: string;
  seconds: number;
  cost: number;
  unconfirmedEstimate?: number;
  inputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  toolCalls: number;
  retries: number;
  pullRequest?: { state: PullRequestState; rework: number };
  providers?: Record<string, number>;
  listPrice?: number | null;
  unpricedGeneration?: boolean;
  diagnoses?: (DiagnosisCategory | 'failed')[];
  size?: SizeSeed;
  number?: number;
}

export interface SizeSeed {
  number: number;
  reviewable: number;
  moved?: number;
  testData?: number;
  lockfile?: number;
  criteria?: number;
  merged?: boolean;
  closedAt?: string;
  url?: string;
}

const GITHUB = 'https://github.com/rameezk/';

const runOf = (seed: Seed): RunRecord => {
  const start = seed.start ?? '2026-09-21T10:00:00.000Z';
  const repository = seed.repository ?? 'forge';
  const dispatched = seed.dispatched ?? true;
  return {
    id: seed.id,
    worker: seed.worker ?? 'builder',
    harness: seed.fingerprint?.harness ?? 'pi',
    model: seed.fingerprint?.model ?? 'anthropic/claude-sonnet-5.5',
    reasoningEffort: seed.fingerprint?.reasoningEffort ?? null,
    startTime: start,
    endTime: seed.running === true ? null : new Date(Date.parse(start) + seed.seconds * 1000).toISOString(),
    status: seed.running === true ? 'running' : 'success',
    costStatus: seed.listPrice !== undefined ? 'subscription' : seed.unconfirmedEstimate !== undefined ? 'unconfirmed' : seed.running === true ? 'pending' : 'billed',
    costUsd: seed.cost,
    costEstimated: false,
    unconfirmedEstimateUsd: seed.unconfirmedEstimate ?? 0,
    listPrice: null,
    inputTokens: seed.inputTokens ?? 100,
    outputTokens: 10,
    cacheReadTokens: seed.cacheReadTokens ?? 0,
    cacheWriteTokens: seed.cacheWriteTokens ?? 0,
    transcriptRef: null,
    sessionId: null,
    error: null,
    ticket: dispatched
      ? { repository, number: seed.number ?? seed.id.length * 1000 + seed.id.charCodeAt(seed.id.length - 1), url: `${GITHUB}${repository}/issues/1` }
      : null,
    aliveAt: null,
    harnessStartTime: null,
    timeoutSeconds: null,
    exceededLimit: null,
    unrecognizedModel: null,
    counters: { toolCalls: seed.toolCalls, failedToolResults: 0, retries: seed.retries, compactions: 0 },
    maxCostUsd: null,
  };
};

const seedGenerations = (store: Store, seed: Seed): void => {
  if (seed.unpricedGeneration === true) {
    store.runs.recordGeneration({
      runId: seed.id,
      generationId: `${seed.id}-gen-unpriced`,
      subagent: null,
      kind: 'message',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      estimatedCostUsd: null,
      listPriceEquivalentUsd: null,
      createdAt: '2026-09-21T10:00:01.000Z',
    });
  }
  if (seed.listPrice !== undefined) {
    store.runs.recordGeneration({
      runId: seed.id,
      generationId: `${seed.id}-gen-1`,
      subagent: null,
      kind: 'message',
      usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
      estimatedCostUsd: null,
      listPriceEquivalentUsd: seed.listPrice,
      createdAt: '2026-09-21T10:00:01.000Z',
    });
  }
  const providers = Object.entries(seed.providers ?? {});
  providers.forEach(([provider, tokens], index) => {
    store.runs.recordGeneration({
      runId: seed.id,
      generationId: `${seed.id}-gen-${index + 1}`,
      subagent: null,
      kind: 'message',
      usage: { inputTokens: tokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      estimatedCostUsd: null,
      createdAt: '2026-09-21T10:00:01.000Z',
    });
  });
  const ids = new Map(store.runs.unsettledGenerations().map(({ generationId, id }) => [generationId, id]));
  store.runs.recordLookups(
    providers.map(([provider], index) => ({
      id: ids.get(`${seed.id}-gen-${index + 1}`)!,
      billing: { costUsd: seed.cost / providers.length, usage: null, reasoningTokens: null, provider, model: null },
    })),
    '2026-09-21T10:30:00.000Z',
  );
};

const seedDiagnoses = (store: Store, seed: Seed): void => {
  (seed.diagnoses ?? []).forEach((result, index) => {
    const id = `${seed.id}-diagnosis-${index}`;
    const { fingerprint: _fingerprint, ...rest } = seed;
    const at = new Date(Date.parse(seed.start ?? '2026-09-21T10:00:00.000Z') + (seed.seconds + 60 * (index + 1)) * 1000).toISOString();
    store.runs.insertRun({ ...runOf({ ...rest, id, worker: 'diagnoser', dispatched: false }), startTime: at, endTime: at });
    const started = store.diagnoses.startDiagnosis(seed.id, id, at);
    store.diagnoses.endDiagnosis(
      started,
      result === 'failed' ? 'failed' : 'done',
      at,
      result === 'failed' ? { detail: 'no diagnosis.json' } : { verdict: { category: result, evidence: [{ turn: 1, note: 'seen' }], suggestedFix: 'fix it' } },
    );
  });
};

export const seedStore = (store: Store, seeds: Seed[]): void => {
  for (const seed of seeds) {
    const run = runOf(seed);
    store.runs.insertRun(run);
    if (seed.fingerprint !== undefined) {
      store.runs.recordFingerprint(seed.id, {
        fingerprint: seed.fingerprint,
        hash: fingerprintHash(seed.fingerprint),
        forgeGitSha: null,
        baseCommit: null,
      });
    }
    seedGenerations(store, seed);
    if (run.ticket === null) continue;
    const failure = { reason: 'unanswered' as const, detail: null };
    if (seed.kind === 'revision') {
      const started = store.workloads.startRevision(run.ticket, [], seed.id, run.startTime, 100);
      assert.ok('started' in started);
      if (seed.running !== true) {
        store.workloads.endRevision(started.started, seed.failed === true ? 'failed' : 'done', run.endTime!, seed.failed === true ? failure : undefined);
      }
      continue;
    }
    if (seed.kind === 'conflict-resolution') {
      const started = store.workloads.startConflictResolution(run.ticket, [], seed.id, run.startTime, 100, { headSha: 'head', defaultSha: 'default' });
      assert.ok('started' in started);
      if (seed.running !== true) {
        store.workloads.endConflictResolution(started.started, seed.failed === true ? 'failed' : 'done', run.endTime!, seed.failed === true ? { reason: 'still-conflicting', detail: null } : undefined);
      }
      continue;
    }
    const started = store.workloads.startDispatch(run.ticket, seed.id, run.startTime, 100, null);
    assert.ok('started' in started);
    if (seed.running === true) continue;
    store.workloads.endDispatch(
      started.started,
      seed.pullRequest === undefined
        ? { state: 'failed', reason: 'no-pull-request', detail: null }
        : { state: 'done', pullRequest: { number: seed.number ?? seed.size?.number ?? 7, url: seed.size?.url ?? `${GITHUB}${run.ticket.repository}/pull/${seed.number ?? seed.size?.number ?? 7}` } },
      run.endTime!,
    );
    if (seed.pullRequest !== undefined && seed.pullRequest.state !== 'open') {
      store.workloads.recordPullRequest(started.started, {
        state: seed.pullRequest.state,
        settledAt: run.endTime,
        rework: seed.pullRequest.rework,
      });
    }
  }
  for (const seed of seeds) seedDiagnoses(store, seed);
  for (const { id, size, repository } of seeds) {
    if (size === undefined) continue;
    store.pullRequestSizes.recordSize({
      repository: repository ?? 'forge',
      number: size.number,
      headSha: `head-${id}`,
      baseSha: 'base',
      merged: size.merged ?? true,
      closedAt: size.closedAt ?? '2026-09-22T10:00:00.000Z',
      measuredAt: '2026-09-23T10:00:00.000Z',
      reviewableLines: size.reviewable,
      lockfileGeneratedLines: size.lockfile ?? 0,
      testDataLines: size.testData ?? 0,
      movedLines: size.moved ?? 0,
      acceptanceCriteria: size.criteria ?? null,
    });
  }
};

export const onSizeTab = (query: string): string => `${query === '' ? '?' : `${query}&`}tab=size`;

export const SPEND_NOW = '2026-10-17T12:00:00.000Z';

export const spendWorkload = (id: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, start: '2026-10-17T09:00:00.000Z', seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

export const openSpend = (seeds: Seed[], query = '', timeZone?: string): Promise<string> =>
  dashboard(seeds, timeZone, { clock: () => new Date(SPEND_NOW) }).costPage(query);

const SEEDED_NOW = '2026-09-28T12:00:00.000Z';

export const dashboard = (seeds: Seed[], timeZone?: string, extra: Partial<AppOptions> = {}) => {
  const store = Store.open(':memory:');
  seedStore(store, seeds);
  const app = createApp({
    store,
    transcripts: new FileTranscriptSource(mkdtempSync(join(tmpdir(), 'forge-transcripts-'))),
    css: '',
    logo: '',
    idiomorph: '',
    client: '',
    clock: () => new Date(SEEDED_NOW),
    ...(timeZone === undefined ? {} : { timeZone }),
    ...extra,
  });
  const page = async (query = ''): Promise<string> => (await app.request(`/insights${query}`)).text();
  return { store, app, page, costPage: (query = ''): Promise<string> => page(onCostTab(query)), sizePage: (query = ''): Promise<string> => page(onSizeTab(query)) };
};

