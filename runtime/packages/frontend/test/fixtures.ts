import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunRecord, Store } from '@forge/shared';
import { createApp, FileTranscriptSource, type AppOptions } from '../src/index.ts';

export const runRecord = (fields: Partial<RunRecord> = {}): RunRecord => ({
  id: 'run',
  worker: 'worker',
  harness: 'pi',
  model: 'model',
  reasoningEffort: null,
  startTime: '2000-01-01T00:00:00.000Z',
  endTime: '2000-01-01T00:00:00.000Z',
  status: 'success',
  costStatus: 'billed',
  costUsd: 0,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  transcriptRef: null,
  sessionId: null,
  error: null,
  ticket: null,
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: null,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: null,
  ...fields,
});

export const appOver = (store: Store, transcriptDir: string = mkdtempSync(join(tmpdir(), 'forge-transcripts-')), options: Partial<AppOptions> = {}) =>
  createApp({ store, transcripts: new FileTranscriptSource(transcriptDir), css: '', logo: '', idiomorph: '', client: '', ...options });
