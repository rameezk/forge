import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Store, type RunFigures, type WorkloadReading } from '@forge/shared';
import { runWorkload, type LookUpModel } from '../src/index.ts';
import {
  aWorker,
  arrayTranscripts,
  discardLines,
  fakeHarness,
  fixedClock,
  message,
  result,
  throwingHarness,
  withoutModelEntry,
  STANDING_INSTRUCTION,
} from './helpers.ts';

const runWith = async (
  events: Parameters<typeof fakeHarness>[0],
  overrides: {
    worker?: Parameters<typeof aWorker>[0];
    hooks?: Parameters<typeof fakeHarness>[1];
  } = {},
) => {
  const store = Store.open(':memory:');
  const harness = fakeHarness(events, overrides.hooks);
  const transcripts = arrayTranscripts();
  const { id } = await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(overrides.worker),
    openTranscript: transcripts.open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock([
      '2026-09-21T10:00:00.000Z',
      '2026-09-21T10:00:05.000Z',
    ]),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });
  return { store, harness, transcripts, run: store.runs.getRun(id) };
};

test('given a declared worker and a harness that ends normally, when it runs on demand, then a run is recorded and finalized as success with an end time and token counts', async () => {
  const store = Store.open(':memory:');
  const harness = fakeHarness([
    message({ usage: { inputTokens: 100, outputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0 } }),
    result({ status: 'success', sessionId: 'sess-1' }),
  ]);

  const { id } = await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock([
      '2026-09-21T10:00:00.000Z',
      '2026-09-21T10:00:05.000Z',
    ]),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });

  const run = store.runs.getRun(id);
  assert.equal(id, 'run-1');
  assert.equal(run?.status, 'success');
  assert.equal(run?.worker, 'refiner');
  assert.equal(run?.harness, 'pi');
  assert.equal(run?.model, 'anthropic/claude-opus-4');
  assert.equal(run?.startTime, '2026-09-21T10:00:00.000Z');
  assert.equal(run?.endTime, '2026-09-21T10:00:05.000Z');
  assert.equal(run?.inputTokens, 100);
  assert.equal(run?.outputTokens, 40);
  assert.equal(run?.sessionId, 'sess-1');
  assert.equal(run?.error, null);
});

test('given a multi-message run, when it completes, then each assistant generation is recorded against the run with its subagent, the tokens are summed, and the cost stays pending for billing to settle', async () => {
  const { store, run } = await runWith([
    message({ usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }, generationId: 'gen-a' }),
    message({
      usage: { inputTokens: 20, outputTokens: 7, cacheReadTokens: 0, cacheWriteTokens: 0 },
      generationId: 'gen-b',
      subagent: 'call_alpha',
    }),
    message({ role: 'user', usage: { inputTokens: 3, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, generationId: null }),
    result({ status: 'success' }),
  ]);

  assert.equal(run?.status, 'success');
  assert.equal(run?.inputTokens, 30);
  assert.equal(run?.outputTokens, 12);
  assert.equal(run?.costUsd, 0);
  assert.equal(run?.costStatus, 'pending');
  assert.deepEqual(
    store.runs.listGenerations('run-1').map(({ generationId, subagent, kind }) => ({ generationId, subagent, kind })),
    [
      { generationId: 'gen-a', subagent: null, kind: 'message' },
      { generationId: 'gen-b', subagent: 'call_alpha', kind: 'message' },
    ],
  );
});

test('given an assistant response with no generation id whose whole prompt was read from or written to the cache, when the run ends, then its tokens are recorded and counted in the run totals', async () => {
  const { store, run } = await runWith([
    message({ usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 900, cacheWriteTokens: 0 }, generationId: null }),
    message({ usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 300 }, generationId: null }),
    result({ status: 'success' }),
  ]);

  assert.equal(store.runs.listGenerations('run-1').length, 2);
  assert.equal(run?.cacheReadTokens, 900);
  assert.equal(run?.cacheWriteTokens, 300);
  assert.equal(run?.costStatus, 'unconfirmed');
});

test('given a harness stream that ends in an error result, when it finishes, then the run is error with the error captured and an end time set', async () => {
  const { run } = await runWith([
    message(),
    result({ status: 'error', error: 'model refused', sessionId: 'sess-9' }),
  ]);

  assert.equal(run?.status, 'error');
  assert.equal(run?.error, 'model refused');
  assert.equal(run?.sessionId, 'sess-9');
  assert.equal(run?.endTime, '2026-09-21T10:00:05.000Z');
});

test('given a runner failure mid-stream, when it finishes, then the run is error with the thrown message and an end time, never left running, and the generation it saw is left pending for billing to settle', async () => {
  const store = Store.open(':memory:');
  const { id } = await runWorkload({
    runs: store.runs,
    harness: throwingHarness([message()], new Error('harness crashed')),
    worker: aWorker(),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });

  const run = store.runs.getRun(id);
  assert.equal(run?.status, 'error');
  assert.equal(run?.error, 'harness crashed');
  assert.equal(run?.endTime, '2026-09-21T10:00:05.000Z');
  assert.equal(run?.costStatus, 'pending');
  assert.deepEqual(
    store.runs.listGenerations(id).map((generation) => generation.generationId),
    ['gen-1'],
  );
});

test('given a harness that throws with a secret in its message, when the run is recorded, then the stored error has the secret redacted', async () => {
  const store = Store.open(':memory:');
  const { id } = await runWorkload({
    runs: store.runs,
    harness: throwingHarness([], new Error('spawn failed for sk-or-secret')),
    worker: aWorker(),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
    secrets: () => ['sk-or-secret'],
  });

  assert.equal(store.runs.getRun(id)?.error, 'spawn failed for [redacted]');
});

test('given a harness stream that ends without a result event, when it finishes, then the run is error, not left running', async () => {
  const { run } = await runWith([message()]);

  assert.equal(run?.status, 'error');
  assert.equal(run?.endTime, '2026-09-21T10:00:05.000Z');
  assert.match(run?.error ?? '', /without a result/);
});

test('given a worker whose harness has begun but not finished, when the store is read mid-run, then a run exists with running status, a start time, no end time and a pending cost', async () => {
  const store = Store.open(':memory:');
  let midRun: ReturnType<Store['runs']['getRun']>;
  const harness = fakeHarness([message(), result({ status: 'success' })], {
    beforeEach: (index) => {
      if (index === 0) {
        midRun = store.runs.getRun('run-1');
      }
    },
  });

  await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });

  assert.equal(midRun?.status, 'running');
  assert.equal(midRun?.startTime, '2026-09-21T10:00:00.000Z');
  assert.equal(midRun?.endTime, null);
  assert.equal(midRun?.costStatus, 'pending');
  assert.equal(midRun?.transcriptRef, 'run-1.jsonl');
});

test('given a harness emitting a multi-event stream, when the worker runs, then the transcript accumulates events as they arrive and the run points at it', async () => {
  const store = Store.open(':memory:');
  const transcripts = arrayTranscripts();
  const events = [
    message({ text: 'first' }),
    message({ text: 'second' }),
    result({ status: 'success' }),
  ];
  const seenCounts: number[] = [];
  const harness = fakeHarness(events, {
    beforeEach: (index) => {
      if (index > 0) {
        seenCounts.push(transcripts.events('run-1').length);
      }
    },
  });

  const { id } = await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(),
    openTranscript: transcripts.open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });

  assert.deepEqual(seenCounts, [2, 3]);
  assert.deepEqual(
    transcripts.events('run-1').slice(1).map(({ at: _at, ...event }) => event),
    events,
  );
  assert.equal(transcripts.closed('run-1'), true);
  assert.equal(store.runs.getRun(id)?.transcriptRef, 'run-1.jsonl');
});

test('given a harness emitting several events, when the worker runs, then every transcript line carries the time the runner\'s clock read as that event arrived', async () => {
  const store = Store.open(':memory:');
  const transcripts = arrayTranscripts();
  let ticks = 0;
  const harness = fakeHarness([
    message({ text: 'first' }),
    message({ text: 'second' }),
    result({ status: 'success' }),
  ]);

  await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(),
    openTranscript: transcripts.open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: () => new Date(Date.UTC(2026, 8, 21, 10, 0, ticks++)).toISOString(),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });

  const stamps = transcripts.events('run-1').map((event) => event.at);
  assert.equal(stamps.length, 4);
  assert.ok(stamps.every((at) => typeof at === 'string'));
  assert.deepEqual([...stamps].sort(), stamps);
  assert.equal(new Set(stamps).size, stamps.length);
});

test('given a worker declared with a reasoning effort, when it runs, then the harness is invoked with that effort', async () => {
  const { harness } = await runWith(
    [message(), result({ status: 'success' })],
    { worker: { reasoningEffort: 'high' } },
  );

  assert.equal(harness.invocations[0]?.reasoningEffort, 'high');
});

test('given one worker declared with a reasoning effort and one without, when each runs, then the run records the configured effort or none', async () => {
  const configured = await runWith([message(), result({ status: 'success' })], {
    worker: { reasoningEffort: 'high' },
  });
  const unset = await runWith([message(), result({ status: 'success' })]);

  assert.equal(configured.run?.reasoningEffort, 'high');
  assert.equal(unset.run?.reasoningEffort, null);
});

test('given a worker with no reasoning effort declared, when it runs, then the harness is invoked at the provider default with no effort set', async () => {
  const { harness } = await runWith([
    message(),
    result({ status: 'success' }),
  ]);

  assert.equal(harness.invocations[0]?.reasoningEffort, undefined);
  assert.equal('reasoningEffort' in (harness.invocations[0] ?? {}), false);
});

test('given a worker whose prompt contains a secret, when it is run, then the first transcript event is the prompt as a user message with the secret redacted', async () => {
  const store = Store.open(':memory:');
  const transcripts = arrayTranscripts();
  await runWorkload({
    runs: store.runs,
    harness: fakeHarness([message(), result({ status: 'success' })]),
    worker: aWorker({ prompt: '/work-on https://example.test/1 sk-or-secret' }),
    openTranscript: transcripts.open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
    secrets: () => ['sk-or-secret'],
  });

  const [first, second] = transcripts.events('run-1');
  assert.deepEqual(first, {
    type: 'message',
    role: 'user',
    text: '/work-on https://example.test/1 [redacted]',
    timestamp: '2026-09-21T10:00:00.000Z',
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    generationId: null,
    at: '2026-09-21T10:00:00.000Z',
  });
  assert.equal(second?.type, 'message');
});

test('given a run whose harness is still working, when 20 seconds pass at a time, then each tick refreshes the run\'s heartbeat, and once the run is finalized it is refreshed no more', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const store = Store.open(':memory:');
  let clock = '2026-09-21T10:00:00.000Z';
  const heartbeats: (string | null)[] = [];
  const tick = (at: string): void => {
    clock = at;
    t.mock.timers.tick(20_000);
    heartbeats.push(store.runs.getRun('run-1')?.aliveAt ?? null);
  };
  const harness = fakeHarness(
    [message({ generationId: 'gen-a' }), result({ status: 'success' })],
    {
      beforeEach: (index) =>
        tick(index === 0 ? '2026-09-21T10:00:20.000Z' : '2026-09-21T10:00:40.000Z'),
    },
  );

  await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: () => clock,
    newId: () => 'run-1',
    ...withoutModelEntry,
  });
  clock = '2026-09-21T10:01:00.000Z';
  t.mock.timers.tick(60_000);

  assert.deepEqual(heartbeats, ['2026-09-21T10:00:20.000Z', '2026-09-21T10:00:40.000Z']);
  assert.equal(store.runs.getRun('run-1')?.aliveAt, '2026-09-21T10:00:40.000Z');
});

test('given a run whose heartbeat write fails, when its 20 seconds pass, then the failure is logged and the run carries on to finish', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const store = Store.open(':memory:');
  t.mock.method(store.runs, 'touchRun', () => {
    throw new Error('database is locked');
  });
  const stderr: string[] = [];
  t.mock.method(process.stderr, 'write', (line: string) => {
    stderr.push(line);
    return true;
  });
  const harness = fakeHarness(
    [message({ generationId: 'gen-a' }), result({ status: 'success' })],
    { beforeEach: (index) => { if (index === 1) t.mock.timers.tick(20_000); } },
  );

  await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });

  assert.equal(store.runs.getRun('run-1')?.status, 'success');
  assert.ok(stderr.includes('run run-1: could not refresh its heartbeat: database is locked\n'), stderr.join(''));
});

test('given a worker with a one-second timeout whose workspace takes longer than that to set up but less than its setup timeout, when the harness then works for less than a second, then the run succeeds and records the moment its harness started', async () => {
  const store = Store.open(':memory:');
  const clock = ['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:02.000Z', '2026-09-21T10:00:03.000Z'];
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  await runWorkload({
    runs: store.runs,
    harness: fakeHarness([message(), result({ status: 'success' })], {
      beforeEach: (index) => (index === 0 ? sleep(600) : undefined),
    }),
    worker: aWorker({ timeoutSeconds: 1 }),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: async () => {
      await sleep(1200);
      return { workDir: '/work/run-1', instruction: STANDING_INSTRUCTION };
    },
    setupTimeoutSeconds: 5,
    now: fixedClock(clock),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });

  const run = store.runs.getRun('run-1');
  assert.equal(run?.status, 'success');
  assert.equal(run?.exceededLimit, null);
  assert.equal(run?.timeoutSeconds, 1);
  assert.equal(run?.harnessStartTime, '2026-09-21T10:00:02.000Z');
});

test('given a worker with no timeout and a harness that outlasts a short wait, when it runs, then it is never stopped and ends on its own result', async () => {
  const { run } = await runWith([message(), result({ status: 'success' })], {
    worker: { timeoutSeconds: null },
    hooks: { beforeEach: (index) => (index === 0 ? new Promise((resolve) => setTimeout(resolve, 1500)) : undefined) },
  });

  assert.equal(run?.status, 'success');
  assert.equal(run?.timeoutSeconds, null);
});

const pricedModel: LookUpModel = async () => ({
  model: {
    price: { input: 0.000002, output: 0.00001, cacheRead: null, cacheWrite: null },
    contextWindow: null,
    maxOutputTokens: null,
    reasoning: false,
  },
});

for (const { name, billedFirst, budget, outcome } of [
  { name: 'dearer than its estimate', billedFirst: 0.001, budget: 0.0015, outcome: 'exceeded' },
  { name: 'cheaper than its estimate', billedFirst: 0.0001, budget: 0.001, outcome: 'success' },
] as const) {
  test(`given a budget and a first generation estimated at 0.0006 USD whose billed cost arrives ${name} before the second, also estimated at 0.0006, when the second is recorded, then the billed cost counts and the run ends ${outcome}`, async () => {
    const store = Store.open(':memory:');

    await runWorkload({
      runs: store.runs,
      harness: fakeHarness(
        [
          message({ generationId: 'gen-1' }),
          message({ generationId: 'gen-2' }),
          result({ status: 'success' }),
        ],
        {
          beforeEach: (index) => {
            if (index !== 1) return;
            const [first] = store.runs.unsettledGenerations();
            assert.ok(first);
            store.runs.recordLookups(
              [
                {
                  id: first.id,
                  billing: { costUsd: billedFirst, usage: null, reasoningTokens: null, provider: null, model: null },
                },
              ],
              '2026-09-21T10:00:03.000Z',
            );
          },
        },
      ),
      worker: aWorker({ maxCostUsd: budget }),
      openTranscript: arrayTranscripts().open,
      openRawEvents: discardLines,
      openRequestRecord: discardLines,
      openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
      now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
      newId: () => 'run-1',
      ...withoutModelEntry,
      lookUpModel: pricedModel,
    });

    assert.equal(store.runs.getRun('run-1')?.status, outcome);
  });
}

test('given a subscription run whose context compacts, when the workload ends, then the compaction generation has its list-price equivalent, is never billed, and the cost status stays subscription', async () => {
  const store = Store.open(':memory:');

  await runWorkload({
    runs: store.runs,
    harness: fakeHarness([
      message({ generationId: 'req-1' }),
      {
        type: 'compaction',
        reason: 'auto',
        tokensBefore: 190000,
        tokensAfter: 1000,
        summary: null,
        error: null,
        calls: [
          {
            generationId: 'req-summary',
            usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
          },
        ],
      },
      result({ status: 'success' }),
    ]),
    worker: aWorker({ harness: 'claude-code', provider: 'anthropic' }),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
    lookUpModel: pricedModel,
  });

  const compaction = store
    .runs.listGenerations('run-1')
    .find(({ kind }) => kind === 'compaction');
  assert.equal(compaction?.generationId, 'req-summary');
  assert.equal(compaction?.estimatedCostUsd, null);
  assert.ok(Math.abs((compaction?.listPriceEquivalentUsd ?? 0) - 0.003) < 1e-12);
  assert.equal(compaction?.billedCostUsd, null);
  assert.equal(store.runs.getRun('run-1')?.costStatus, 'subscription');
});

test('given a subscription run whose cache is warmed, when the workload ends, then the cache_warm generation has its list-price equivalent, is never billed, and the cost status stays subscription', async () => {
  const store = Store.open(':memory:');

  await runWorkload({
    runs: store.runs,
    harness: fakeHarness([
      message({ generationId: 'req-1' }),
      {
        type: 'cache_warm',
        generationId: 'req-warm',
        usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
      },
      result({ status: 'success' }),
    ]),
    worker: aWorker({ harness: 'claude-code', provider: 'anthropic' }),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
    lookUpModel: pricedModel,
  });

  const warm = store
    .runs.listGenerations('run-1')
    .find(({ kind }) => kind === 'cache_warm');
  assert.equal(warm?.generationId, 'req-warm');
  assert.equal(warm?.estimatedCostUsd, null);
  assert.ok(Math.abs((warm?.listPriceEquivalentUsd ?? 0) - 0.003) < 1e-12);
  assert.equal(warm?.billedCostUsd, null);
  assert.equal(store.runs.getRun('run-1')?.costStatus, 'subscription');
});

const zeroUsage = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };

const runWithModels = async (events: Parameters<typeof fakeHarness>[0], subscription: boolean) => {
  const store = Store.open(':memory:');
  await runWorkload({
    runs: store.runs,
    harness: fakeHarness([...events, result({ status: 'success' })]),
    worker: aWorker(subscription ? { harness: 'claude-code', provider: 'anthropic' } : {}),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
    lookUpModel: pricedModel,
  });
  return store;
};

test('given a subscription workload whose harness yields a message, a compaction and a cache warm each carrying a model, when the run ends, then each generation records that model and only a list-price equivalent', async () => {
  const store = await runWithModels(
    [
      message({ generationId: 'req-1', model: 'claude-opus-5-5' }),
      {
        type: 'compaction',
        reason: 'auto',
        tokensBefore: 190000,
        tokensAfter: 1000,
        summary: null,
        error: null,
        calls: [{ generationId: 'req-summary', usage: zeroUsage, model: 'claude-haiku-5-5' }],
      },
      { type: 'cache_warm', generationId: 'req-warm', usage: zeroUsage, model: 'claude-opus-5-5' },
    ],
    true,
  );

  const generations = store.runs.listGenerations('run-1');
  assert.deepEqual(
    generations.map(({ generationId, servedModel }) => [generationId, servedModel]),
    [
      ['req-1', 'claude-opus-5-5'],
      ['req-summary', 'claude-haiku-5-5'],
      ['req-warm', 'claude-opus-5-5'],
    ],
  );
  assert.deepEqual(
    generations.map(({ billedCostUsd, estimatedCostUsd }) => [billedCostUsd, estimatedCostUsd]),
    [[null, null], [null, null], [null, null]],
  );
  assert.ok(generations.every(({ listPriceEquivalentUsd }) => listPriceEquivalentUsd !== null));
});

test('given a generation whose harness named no model, when the run ends, then it has no served model', async () => {
  const store = await runWithModels([message({ generationId: 'req-1' })], true);

  assert.equal(store.runs.listGenerations('run-1')[0]?.servedModel, null);
});

const billing = (model: string | null) => ({
  costUsd: 0.001,
  usage: null,
  reasoningTokens: null,
  provider: null,
  model,
});

test('given an OpenRouter generation recorded with the harness\'s model, when billing settles it with a model, then the served model is the one billing returned', async () => {
  const store = await runWithModels([message({ generationId: 'gen-1', model: 'claude-opus-5-5' })], false);
  const [pending] = store.runs.unsettledGenerations();
  assert.ok(pending);

  store.runs.recordLookups([{ id: pending.id, billing: billing('anthropic/claude-opus-5.5') }], '2026-09-21T10:01:00.000Z');

  assert.equal(store.runs.listGenerations('run-1')[0]?.servedModel, 'anthropic/claude-opus-5.5');
});

for (const [name, result] of [
  ['returns no model', { billing: billing(null) }],
  ['fails', { error: 'timeout', givenUp: false }],
  ['gives up', { error: 'never billed', givenUp: true }],
] as const) {
  test(`given a generation recorded with the harness's model, when its billing lookup ${name}, then it keeps that served model`, async () => {
    const store = await runWithModels([message({ generationId: 'gen-1', model: 'claude-opus-5-5' })], false);
    const [pending] = store.runs.unsettledGenerations();
    assert.ok(pending);

    store.runs.recordLookups([{ id: pending.id, ...result }], '2026-09-21T10:01:00.000Z');

    assert.equal(store.runs.listGenerations('run-1')[0]?.servedModel, 'claude-opus-5-5');
  });
}

const hangingSetup = async (
  worker: Parameters<typeof aWorker>[0],
  stage: string,
  setupTimeoutSeconds = 0.2,
) => {
  const store = Store.open(':memory:');
  const harness = fakeHarness([message(), result({ status: 'success' })]);
  const stopped: boolean[] = [];
  const { cause } = await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(worker),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: (_, setup) => {
      setup.stage(stage);
      return new Promise((_resolve, reject) => {
        setup.signal.addEventListener('abort', () => {
          stopped.push(true);
          reject(new Error('aborted'));
        });
      });
    },
    setupTimeoutSeconds,
    now: fixedClock(['2026-09-21T10:00:00.000Z', '2026-09-21T10:00:05.000Z']),
    newId: () => 'run-1',
    ...withoutModelEntry,
  });
  return { run: store.runs.getRun('run-1'), harness, stopped, cause };
};

test('given a worker with a timeout and a workspace whose setup never finishes, when the run starts, then it ends as an error once the setup timeout passes, naming the limit and the stage, and the harness never starts', async () => {
  const { run, harness, stopped } = await hangingSetup({ timeoutSeconds: 3600 }, 'devShell');

  assert.equal(run?.status, 'error');
  assert.equal(run?.exceededLimit, null);
  assert.equal(run?.error, 'setup did not finish within 0.2s, stuck in the devShell');
  assert.equal(run?.harnessStartTime, null);
  assert.equal(harness.invocations.length, 0);
  assert.deepEqual(stopped, [true]);
});

test('given a worker with no timeout and a workspace whose setup never finishes, when the run starts, then it ends as an error at the setup timeout', async () => {
  const { run } = await hangingSetup({ timeoutSeconds: null }, 'clone');

  assert.equal(run?.status, 'error');
  assert.equal(run?.error, 'setup did not finish within 0.2s, stuck in the clone');
});

const beatingRun = async (t: TestContext, readings: WorkloadReading) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const store = Store.open(':memory:');
  let clock = '2026-09-21T10:00:00.000Z';
  const beats: { aliveAt: string | null; figures: RunFigures | null }[] = [];
  const harness = fakeHarness(
    [message({ generationId: 'gen-a' }), result({ status: 'success' })],
    {
      beforeEach: (index) => {
        clock = index === 0 ? '2026-09-21T10:00:20.000Z' : '2026-09-21T10:00:40.000Z';
        t.mock.timers.tick(20_000);
        beats.push({ aliveAt: store.runs.getRun('run-1')?.aliveAt ?? null, figures: store.runs.figuresOfRun('run-1') });
      },
    },
  );

  await runWorkload({
    runs: store.runs,
    harness,
    worker: aWorker(),
    openTranscript: arrayTranscripts().open,
    openRawEvents: discardLines,
    openRequestRecord: discardLines,
    openWorkspace: () => ({ workDir: '/work/run-1', instruction: STANDING_INSTRUCTION }),
    now: () => clock,
    newId: () => 'run-1',
    reading: readings,
    ...withoutModelEntry,
  });
  return { store, beats };
};

test('given a workload whose memory rises and falls and that has a command killed, when it ends, then its run holds the highest memory reading, its CPU time and the kill, including what happened after the last heartbeat', async (t) => {
  const readings = [
    { memoryBytes: 300, cpuTimeUsec: 1_000, killedCommands: 0 },
    { memoryBytes: 900, cpuTimeUsec: 2_000, killedCommands: 0 },
    { memoryBytes: 100, cpuTimeUsec: 3_000, killedCommands: 1 },
  ];

  const { store, beats } = await beatingRun(t, () => readings.shift()!);

  assert.deepEqual(beats.map(({ figures }) => figures?.peakMemoryBytes), [300, 900]);
  assert.deepEqual(store.runs.figuresOfRun('run-1'), { peakMemoryBytes: 900, cpuTimeUsec: 3_000, killedCommands: 1 });
});

test('given a box reading that fails, when the runner refreshes its heartbeat, then the heartbeat is still refreshed, the workload carries on and no figure is recorded', async (t) => {
  const stderr: string[] = [];
  t.mock.method(process.stderr, 'write', (line: string) => {
    stderr.push(line);
    return true;
  });

  const { store, beats } = await beatingRun(t, () => {
    throw new Error('EACCES: memory.current');
  });

  assert.deepEqual(beats.map(({ aliveAt }) => aliveAt), ['2026-09-21T10:00:20.000Z', '2026-09-21T10:00:40.000Z']);
  assert.equal(store.runs.getRun('run-1')?.status, 'success');
  assert.equal(store.runs.figuresOfRun('run-1'), null);
  assert.match(stderr.join(''), /run run-1: could not record its figures: EACCES: memory\.current/);
});
