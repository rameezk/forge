import {
  errorMessage,
  startHeartbeat,
  type ExceededLimit,
  type GenerationKind,
  type HarnessEvent,
  type ListPrice,
  type RunStatus,
  type RunCounters,
  type RunTicket,
  type Runs,
  type TokenUsage,
  type WorkloadReading,
  countEvent,
  noCounters,
  notOpenRouterIdReason,
} from '@forge/shared';
import {
  invocationFor,
  type Harness,
  type Worker,
  type Workspace,
} from './harness.ts';
import { FingerprintRecorder } from './fingerprint.ts';
import type { LookUpModel } from './openrouter.ts';
import { DEFAULT_SETUP_TIMEOUT_SECONDS } from './config.ts';
import { providerSpec } from './provider.ts';
import { boundedBySetupTimeout, type Setup } from './setup.ts';
import {
  transcriptPolicy,
  type JsonLinesWriter,
  type TranscriptWriter,
} from './transcript.ts';

export interface RunWorkloadOptions {
  runs: Runs;
  harness: Harness;
  worker: Worker;
  openTranscript: (runId: string) => TranscriptWriter;
  openRawEvents: (runId: string) => JsonLinesWriter;
  openRequestRecord: (runId: string) => JsonLinesWriter;
  openWorkspace: (runId: string, setup: Setup) => Workspace | Promise<Workspace>;
  setupTimeoutSeconds?: number;
  now: () => string;
  newId: () => string;
  lookUpModel: LookUpModel;
  secrets?: () => readonly string[];
  ticket?: RunTicket;
  forgeGitSha?: string | null;
  reading?: WorkloadReading;
}

export interface WorkloadResult {
  id: string;
  finalMessage: string | null;
  cause: unknown;
}

interface BilledCall {
  kind: GenerationKind;
  generationId: string | null;
  subagent: string | null;
  usage: TokenUsage;
  model: string | null;
}

const hasUsage = (usage: TokenUsage): boolean =>
  Object.values(usage).some((count) => count > 0);

const callOf = (
  kind: GenerationKind,
  generationId: string | null,
  subagent: string | undefined,
  usage: TokenUsage,
  model: string | undefined,
): BilledCall[] =>
  generationId !== null || hasUsage(usage)
    ? [{ kind, generationId, subagent: subagent ?? null, usage, model: model ?? null }]
    : [];

const billedCalls = (event: HarnessEvent): BilledCall[] => {
  if (event.type === 'message') {
    return event.role === 'assistant'
      ? callOf('message', event.generationId, event.subagent, event.usage, event.model)
      : [];
  }
  if (event.type === 'compaction') {
    return (event.calls ?? []).flatMap(({ generationId, usage, model }) =>
      callOf('compaction', generationId, event.subagent, usage, model),
    );
  }
  if (event.type === 'cache_warm') {
    return callOf('cache_warm', event.generationId, event.subagent, event.usage, event.model);
  }
  return [];
};

const estimatedCost = (price: ListPrice | null, usage: TokenUsage): number | null => {
  if (price === null) return null;
  let cost = 0;
  for (const [tokens, perToken] of [
    [usage.inputTokens, price.input],
    [usage.outputTokens, price.output],
    [usage.cacheReadTokens, price.cacheRead],
    [usage.cacheWriteTokens, price.cacheWrite],
  ] as const) {
    if (tokens === 0) continue;
    if (perToken === null) return null;
    cost += tokens * perToken;
  }
  return Number.isFinite(cost) ? cost : null;
};

export const runWorkload = async (
  options: RunWorkloadOptions,
): Promise<WorkloadResult> => {
  const { runs, harness, worker, openTranscript, openWorkspace, now, newId } =
    options;
  const policy = transcriptPolicy(options.secrets ?? (() => []));
  const id = newId();
  const startTime = now();
  const subscription = providerSpec(worker.provider).subscription;
  const outcome = await options.lookUpModel(worker.model);
  const listed = 'model' in outcome ? outcome.model : null;
  if ('reason' in outcome) {
    process.stderr.write(
      `run ${id}: could not look up OpenRouter's models entry for ${worker.model} (${outcome.reason}), so its ${subscription ? 'generations show no list-price equivalent' : 'unbilled generations show no estimated cost'}\n`,
    );
  }
  const listPrice = listed?.price ?? null;
  const harnessRun = harness.open({ runId: id, model: worker.model, listedModel: listed });
  const transcript = openTranscript(id);
  const rawEvents = options.openRawEvents(id);
  const requestRecord = options.openRequestRecord(id);

  runs.insertRun({
    id,
    worker: worker.name,
    harness: worker.harness,
    model: worker.model,
    reasoningEffort: worker.reasoningEffort ?? null,
    startTime,
    endTime: null,
    status: 'running',
    costStatus: subscription ? 'subscription' : 'pending',
    costUsd: 0,
    costEstimated: false,
    unconfirmedEstimateUsd: 0,
    listPrice,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    transcriptRef: transcript.ref,
    sessionId: null,
    error: null,
    ticket: options.ticket ?? null,
    aliveAt: null,
    harnessStartTime: null,
    timeoutSeconds: worker.timeoutSeconds ?? null,
    maxCostUsd: worker.maxCostUsd ?? null,
    exceededLimit: null,
    unrecognizedModel: null,
    counters: null,
  });
  const recordFigures = (): void => {
    try {
      const figures = options.reading?.();
      if (figures) runs.recordFigures(id, figures);
    } catch (error) {
      process.stderr.write(`run ${id}: could not record its figures: ${errorMessage(error)}\n`);
    }
  };
  const stopHeartbeat = startHeartbeat(
    () => {
      runs.touchRun(id, now());
      recordFigures();
    },
    (error) =>
      process.stderr.write(
        `run ${id}: could not refresh its heartbeat: ${errorMessage(error)}\n`,
      ),
  );

  const recordGeneration = (call: BilledCall): void => {
    if (call.generationId === null && !subscription) {
      process.stderr.write(
        `run ${id}: a model call used tokens but has no generation id, so its cost is unconfirmed\n`,
      );
    }
    const priced = estimatedCost(listPrice, call.usage);
    const givenUpBecause =
      subscription || call.generationId === null
        ? null
        : notOpenRouterIdReason(call.generationId);
    if (givenUpBecause !== null) {
      process.stderr.write(
        `run ${id}: gave up on a generation, ${givenUpBecause}, so it can never be billed\n`,
      );
    }
    runs.recordGeneration({
      runId: id,
      generationId: call.generationId,
      subagent: call.subagent,
      kind: call.kind,
      usage: call.usage,
      servedModel: call.model,
      estimatedCostUsd: subscription ? null : priced,
      listPriceEquivalentUsd: subscription ? priced : null,
      ...(givenUpBecause === null ? {} : { givenUpBecause }),
      createdAt: now(),
    });
  };

  let status: RunStatus = 'error';
  let sessionId: string | null = null;
  let error: string | null = 'harness stream ended without a result';
  let finalMessage: string | null = null;
  let thrown: unknown = null;
  let fingerprint: FingerprintRecorder | null = null;
  let exceeded: ExceededLimit | null = null;
  const counters: RunCounters = noCounters();
  const stop = new AbortController();
  let stopTimeout = (): void => {};

  try {
    if (worker.maxCostUsd != null && 'reason' in outcome) {
      throw new Error(
        `worker ${worker.name} has a budget of ${worker.maxCostUsd} USD but ${worker.model} could not be priced (${outcome.reason}), so the workload was refused before it started`,
      );
    }
    const promptEvent = policy.record({
      type: 'message',
      role: 'user',
      text: worker.prompt,
      timestamp: startTime,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      generationId: null,
      at: startTime,
    });
    await transcript.append(promptEvent);
    const { invocation, recorder } = await boundedBySetupTimeout(
      { seconds: options.setupTimeoutSeconds ?? DEFAULT_SETUP_TIMEOUT_SECONDS },
      async (setup) => {
        const workspace = await openWorkspace(id, setup);
        setup.signal.throwIfAborted();
        setup.stage('skills');
        const invocation = invocationFor(worker, workspace);
        const basis = await harnessRun.prepare(invocation, setup);
        setup.signal.throwIfAborted();
        setup.stage('harness');
        const recorder = new FingerprintRecorder({
          worker,
          identity: await harnessRun.identity(),
          basis,
          baseCommit: invocation.baseCommit ?? null,
          forgeGitSha: options.forgeGitSha ?? null,
          record: (recorded) => runs.recordFingerprint(id, recorded),
        });
        return { invocation, recorder };
      },
    );
    fingerprint = recorder;
    const sinks = {
      stop: stop.signal,
      rawEvent: (event: unknown): void => {
        rawEvents.append(policy.redactValue(event));
      },
      requestRecord: (line: unknown): void => {
        recorder.observe(line);
        requestRecord.append(policy.redactValue(line));
      },
    };
    runs.markHarnessStarted(id, now());
    if (worker.timeoutSeconds != null) {
      const timer = setTimeout(() => {
        exceeded = 'timeout';
        stop.abort();
      }, worker.timeoutSeconds * 1000);
      stopTimeout = () => clearTimeout(timer);
    }
    for await (const harnessEvent of harnessRun.run(invocation, sinks)) {
      const arrived = now();
      if (harnessEvent.type === 'skill_load') {
        const { type: _type, ...load } = harnessEvent;
        runs.recordSkillLoad({ ...load, runId: id, loadedAt: now() });
        continue;
      }
      if (harnessEvent.type === 'unrecognized_model') {
        runs.recordUnrecognizedModel(id, harnessEvent.model);
        continue;
      }
      const event = { ...policy.record(harnessEvent), at: arrived };
      await transcript.append(event);
      countEvent(counters, event);
      const calls = billedCalls(event);
      if (calls.length > 0) {
        calls.forEach(recordGeneration);
        if (exceeded === null && worker.maxCostUsd != null) {
          const spend = runs.workloadSpend(id);
          if (spend.unpriced || spend.costUsd > worker.maxCostUsd) {
            exceeded = 'budget';
            stop.abort();
            break;
          }
        }
      }
      if (event.type === 'message') {
        if (
          event.role === 'assistant' &&
          event.subagent === undefined &&
          event.text.trim() !== ''
        ) {
          finalMessage = event.text;
        }
      } else if (event.type === 'result') {
        status = event.status;
        sessionId = event.sessionId;
        error = event.error;
      }
    }
  } catch (cause) {
    thrown = cause;
    status = 'error';
    error = policy.redact(
      cause instanceof Error ? cause.message : String(cause),
    );
  } finally {
    fingerprint?.finish();
    stopTimeout();
    stopHeartbeat();
    recordFigures();
    await transcript.close();
    rawEvents.close();
    requestRecord.close();
  }

  if (exceeded !== null) {
    status = 'exceeded';
    error = `the workload was stopped after its ${exceeded} was exceeded`;
  }

  runs.finalizeRun(id, {
    endTime: now(),
    status,
    sessionId,
    error,
    counters,
    ...(exceeded === null ? {} : { exceededLimit: exceeded }),
  });

  return { id, finalMessage, cause: thrown };
};
