import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store, transcriptLine } from '@forge/shared';
import type { DiskReading, HarnessEvent, LookupResult, RunRecord } from '@forge/shared';
import { createApp, FileTranscriptSource } from '../src/index.ts';

const CHECK_INTERVAL_MS = 5;

const sampleRun = (overrides: Partial<RunRecord> = {}): RunRecord => ({
  id: 'run-01',
  worker: 'refiner',
  harness: 'pi',
  model: 'anthropic/claude-opus-4',
  reasoningEffort: null,
  startTime: '2026-09-21T10:00:00.000Z',
  endTime: '2026-09-21T10:03:20.000Z',
  status: 'success',
  costStatus: 'billed',
  costUsd: 0.1234,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 4200,
  outputTokens: 850,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  transcriptRef: null,
  sessionId: 'sess-abc',
  error: null,
  ticket: null,
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: null,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: null,
  ...overrides,
});

const dashboard = (t: TestContext, disk?: DiskReading, clock?: () => Date) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-events-'));
  const path = join(stateDir, 'forge.db');
  const writer = Store.open(path);
  const reader = Store.open(path);
  const transcriptsDir = join(stateDir, 'transcripts');
  mkdirSync(transcriptsDir);
  const app = createApp({
    store: reader,
    transcripts: new FileTranscriptSource(transcriptsDir),
    css: '',
    logo: '',
    idiomorph: '',
    client: '',
    checkIntervalMs: CHECK_INTERVAL_MS,
    ...(disk === undefined ? {} : { disk }),
    ...(clock === undefined ? {} : { clock }),
  });
  t.after(() => {
    writer.close();
    reader.close();
    rmSync(stateDir, { recursive: true, force: true });
  });
  const appendEvent = (ref: string, event: HarnessEvent) => appendFileSync(join(transcriptsDir, ref), transcriptLine(event));
  const writeTranscript = (ref: string) => writeFileSync(join(transcriptsDir, ref), '');
  return { app, writer, appendEvent, writeTranscript };
};

const message = (text: string): HarnessEvent => ({
  type: 'message',
  role: 'assistant',
  text,
  usage: { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
  generationId: null,
});

const runningRun = sampleRun({ status: 'running', endTime: null, costStatus: 'pending', costUsd: 0, transcriptRef: 'run-01.jsonl' });

type ServerEvent = { event: string; data: string };

const renderedVersion = async (app: ReturnType<typeof createApp>, page: string): Promise<string | undefined> => {
  const html = await (await app.request(page)).text();
  const encoded = /<span id="live"[^>]* data-version="([^"]*)"/.exec(html)?.[1];
  return encoded === undefined ? undefined : encoded.replaceAll('&quot;', '"').replaceAll('&amp;', '&');
};

const streamEvents = async (t: TestContext, app: ReturnType<typeof createApp>, page: string, version?: string) => {
  const versionParam = version === undefined ? '' : `&version=${encodeURIComponent(version)}`;
  const res = await app.request(`/events?page=${encodeURIComponent(page)}${versionParam}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^text\/event-stream\b/);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel());
  let buffer = '';
  const next = async (): Promise<ServerEvent | null> => {
    let end = buffer.indexOf('\n\n');
    while (end === -1) {
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += value;
      end = buffer.indexOf('\n\n');
    }
    const fields = new Map(
      buffer
        .slice(0, end)
        .split('\n')
        .map((line) => {
          const colon = line.indexOf(':');
          return [line.slice(0, colon), line.slice(colon + 1).replace(/^ /, '')] as const;
        }),
    );
    buffer = buffer.slice(end + 2);
    return { event: fields.get('event') ?? 'message', data: fields.get('data') ?? '' };
  };
  const connected = version === undefined ? await next() : undefined;
  const nextWithin = (checks: number): Promise<ServerEvent | null | 'quiet'> =>
    Promise.race([next(), sleep(checks * CHECK_INTERVAL_MS).then(() => 'quiet' as const)]);
  return { connected, next, nextWithin };
};

test('given a client streaming events for the runs list, when a new run is recorded in the store, then the stream emits a change signal', async (t) => {
  const { app, writer } = dashboard(t);
  const stream = await streamEvents(t, app, '/workloads');

  writer.runs.insertRun(sampleRun());

  const signal = await stream.next();
  assert.equal(signal?.event, 'change');
});

test('given a client streaming events for the Board, when a generation is recorded for a running workload, then no change signal is emitted', async (t) => {
  const { app, writer } = dashboard(t);
  writer.runs.insertRun(sampleRun({ status: 'running', endTime: null, costStatus: 'pending', costUsd: 0 }));
  const stream = await streamEvents(t, app, '/');

  writer.runs.recordGeneration({
    runId: 'run-01',
    generationId: 'gen-01',
    subagent: null,
    kind: 'message',
    usage: { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
    estimatedCostUsd: null,
    createdAt: '2026-09-21T10:01:00.000Z',
  });

  assert.equal(await stream.nextWithin(40), 'quiet');
});

test('given a client opening a page\'s stream, when it connects, then the stream emits a change signal at once, so the client catches up with any write since it loaded the page', async (t) => {
  const { app } = dashboard(t);

  const stream = await streamEvents(t, app, '/workloads');

  assert.equal(stream.connected?.event, 'change');
});

test('given a live page rendered with no change since, when its stream connects with the rendered version, then no change signal is emitted', async (t) => {
  const { app } = dashboard(t);
  const version = await renderedVersion(app, '/workloads');
  assert.notEqual(version, undefined);

  const stream = await streamEvents(t, app, '/workloads', version);

  assert.equal(await stream.nextWithin(40), 'quiet');
});

test('given a live page rendered before a store write, when its stream connects with the rendered version after the write, then the stream emits a change signal at once', async (t) => {
  const { app, writer } = dashboard(t);
  const version = await renderedVersion(app, '/workloads');
  assert.notEqual(version, undefined);
  writer.runs.insertRun(sampleRun());

  const stream = await streamEvents(t, app, '/workloads', version);

  assert.equal((await stream.next())?.event, 'change');
});

test('given a run detail page rendered before its transcript grew, when its stream connects with the rendered version after the growth, then the stream emits a change signal at once', async (t) => {
  const { app, writer, appendEvent, writeTranscript } = dashboard(t);
  writer.runs.insertRun(runningRun);
  writeTranscript('run-01.jsonl');
  const version = await renderedVersion(app, '/runs/run-01');
  assert.notEqual(version, undefined);
  appendEvent('run-01.jsonl', message('Reading the ticket.'));

  const stream = await streamEvents(t, app, '/runs/run-01', version);

  assert.equal((await stream.next())?.event, 'change');
});

test('given a page that does not update live, when its events are requested, then they are not found', async (t) => {
  const { app } = dashboard(t);

  for (const page of ['/runs/run-01', '/runs/%E0%A4%A', '/events', '/assets/x.css', '']) {
    const res = await app.request(`/events?page=${encodeURIComponent(page)}`);
    assert.equal(res.status, 404, `${page} should have no event stream`);
  }
  assert.equal((await app.request('/events')).status, 404);
});

test('given a client streaming events for a running workload\'s detail page, when an event is appended to its transcript, then the stream emits a change signal', async (t) => {
  const { app, writer, appendEvent, writeTranscript } = dashboard(t);
  writer.runs.insertRun(runningRun);
  writeTranscript('run-01.jsonl');
  const stream = await streamEvents(t, app, '/runs/run-01');

  appendEvent('run-01.jsonl', message('Reading the ticket.'));

  const signal = await stream.next();
  assert.equal(signal?.event, 'change');
});

test('given a client streaming events for a running workload\'s filtered full transcript page, when an event is appended to its transcript, then the stream emits a change signal', async (t) => {
  const { app, writer, appendEvent, writeTranscript } = dashboard(t);
  writer.runs.insertRun(runningRun);
  writeTranscript('run-01.jsonl');
  const stream = await streamEvents(t, app, '/runs/run-01/transcript?show=messages');

  appendEvent('run-01.jsonl', message('Reading the ticket.'));

  const signal = await stream.next();
  assert.equal(signal?.event, 'change');
});

test('given a client streaming events for a full transcript page of no such workload, when its events are requested, then they are not found', async (t) => {
  const { app } = dashboard(t);

  const res = await app.request(`/events?page=${encodeURIComponent('/runs/nope/transcript')}`);

  assert.equal(res.status, 404);
});

const generation = {
  runId: 'run-01',
  generationId: 'gen-01',
  subagent: null,
  kind: 'message' as const,
  usage: { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
  estimatedCostUsd: null,
  createdAt: '2026-09-21T10:01:00.000Z',
};

const ended = { status: 'success', endTime: '2026-09-21T10:03:20.000Z', sessionId: 'sess-abc', error: null } as const;

const settlements: [string, (id: number) => LookupResult][] = [
  ['billed', (id) => ({ id, billing: { costUsd: 0.25, usage: null, reasoningTokens: null, provider: 'Anthropic', model: null } })],
  ['unconfirmed', (id) => ({ id, error: 'not found', givenUp: true })],
];

for (const [costStatus, lookup] of settlements) {
  test(`given a client streaming events for a workload's detail page, when the workload has ended and its cost status becomes ${costStatus}, then the stream emits done and closes`, async (t) => {
    const { app, writer, writeTranscript } = dashboard(t);
    writer.runs.insertRun(runningRun);
    writeTranscript('run-01.jsonl');
    writer.runs.recordGeneration(generation);
    writer.runs.finalizeRun('run-01', ended);
    const stream = await streamEvents(t, app, '/runs/run-01');

    const [unsettled] = writer.runs.unsettledGenerations();
    writer.runs.recordLookups([lookup(unsettled!.id)], '2026-09-21T10:05:00.000Z');

    let signal = await stream.next();
    while (signal?.event === 'change') signal = await stream.next();
    assert.equal(signal?.event, 'done');
    assert.equal(await stream.next(), null);
  });
}

const unsettled: [string, (writer: Store) => void][] = [
  ['is still running', () => {}],
  ['has ended with cost status pending', (writer) => writer.runs.finalizeRun('run-01', ended)],
];

for (const [state, reach] of unsettled) {
  test(`given a client streaming events for a workload that ${state}, when a check runs, then the stream stays open`, async (t) => {
    const { app, writer, writeTranscript } = dashboard(t);
    writer.runs.insertRun(runningRun);
    writeTranscript('run-01.jsonl');
    writer.runs.recordGeneration(generation);
    reach(writer);
    const stream = await streamEvents(t, app, '/runs/run-01');

    const signal = await stream.nextWithin(40);

    assert.equal(signal, 'quiet');
  });
}

test("given an open detail page of a finished and billed workload whose dispatch is unsettled, when the dispatch settles, then the stream stays open until then, signals the change and closes", async (t) => {
  const { app, writer } = dashboard(t);
  writer.runs.insertRun(sampleRun({ id: 'run-01', status: 'success', costStatus: 'billed' }));
  const dispatch = writer.workloads.startDispatch({ repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/issues/7' }, 'run-01', new Date().toISOString(), 10, null);
  assert.ok('started' in dispatch);
  const version = await renderedVersion(app, '/runs/run-01');
  assert.notEqual(version, undefined);
  const stream = await streamEvents(t, app, '/runs/run-01', version);

  const pending = stream.next();
  assert.equal(await Promise.race([pending, sleep(40 * CHECK_INTERVAL_MS).then(() => 'quiet')]), 'quiet');
  writer.workloads.endDispatch(dispatch.started, { state: 'failed', reason: 'draft', detail: null }, '2026-09-21T10:06:00.000Z');

  assert.equal((await pending)?.event, 'change');
  assert.equal((await stream.next())?.event, 'done');
  assert.equal(await stream.next(), null);
});

test("given an open detail page of a finished workload whose dispatch is unsettled, when the dispatch goes stale with nothing written, then the stream signals the change and closes", async (t) => {
  let now = Date.now();
  const { app, writer } = dashboard(t, undefined, () => new Date(now));
  writer.runs.insertRun(sampleRun({ id: 'run-01', status: 'success', costStatus: 'billed' }));
  writer.workloads.startDispatch({ repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/issues/7' }, 'run-01', new Date(now).toISOString(), 10, null);
  const stream = await streamEvents(t, app, '/runs/run-01', await renderedVersion(app, '/runs/run-01'));

  const pending = stream.next();
  assert.equal(await Promise.race([pending, sleep(40 * CHECK_INTERVAL_MS).then(() => 'quiet')]), 'quiet');
  now += 60 * 60 * 1000;

  assert.equal((await pending)?.event, 'change');
  assert.equal((await stream.next())?.event, 'done');
});

test('given a client streaming events for a filtered insights page, when a workload in a shown cohort ends, then the stream emits a change signal', async (t) => {
  const { app, writer } = dashboard(t);
  const fingerprint = {
    model: 'anthropic/claude-opus-4',
    reasoningEffort: null,
    harnessArgs: [],
    harnessVersion: null,
    promptTemplate: 'abcd1234',
    systemPrompt: null,
    tools: null,
    skills: null,
  };
  writer.runs.insertRun(runningRun);
  writer.runs.recordFingerprint('run-01', { fingerprint, hash: 'cohort', forgeGitSha: null, baseCommit: null });
  const stream = await streamEvents(t, app, '/insights?manual=1&worker=refiner');

  writer.runs.finalizeRun('run-01', { status: 'success', sessionId: null, error: null, endTime: '2026-09-21T10:03:20.000Z' });

  const signal = await stream.next();
  assert.equal(signal?.event, 'change');
  assert.equal(signal?.data, '/insights?manual=1&worker=refiner');
});

test('given a client streaming events for a ticket attempts page, when an attempt at that ticket ends, then the stream emits a change signal', async (t) => {
  const { app, writer } = dashboard(t);
  const ticket = { repository: 'forge', number: 42, url: 'https://github.com/rameezk/forge/issues/42' };
  writer.runs.insertRun({ ...runningRun, ticket });
  const started = writer.workloads.startDispatch(ticket, 'run-01', runningRun.startTime, 100, null);
  assert.ok('started' in started);
  const stream = await streamEvents(t, app, '/tickets/forge/42');

  writer.runs.finalizeRun('run-01', { status: 'success', sessionId: null, error: null, endTime: '2026-09-21T10:03:20.000Z' });

  const signal = await stream.next();
  assert.equal(signal?.event, 'change');
  assert.equal(signal?.data, '/tickets/forge/42');
});

test('given a client streaming events for a cohort page, when another cohort appears, then the stream emits a change signal', async (t) => {
  const { app, writer } = dashboard(t);
  const fingerprint = {
    model: 'anthropic/claude-opus-4',
    reasoningEffort: null,
    harnessArgs: [],
    harnessVersion: null,
    promptTemplate: 'abcd1234',
    systemPrompt: null,
    tools: null,
    skills: null,
  };
  const page = `/cohorts/${'a'.repeat(64)}`;
  writer.runs.insertRun(sampleRun({ id: 'run-01' }));
  writer.runs.recordFingerprint('run-01', { fingerprint, hash: 'a'.repeat(64), forgeGitSha: null, baseCommit: null });
  const stream = await streamEvents(t, app, page);

  writer.runs.insertRun(sampleRun({ id: 'run-02' }));
  writer.runs.recordFingerprint('run-02', { fingerprint: { ...fingerprint, skills: 'k' }, hash: 'b'.repeat(64), forgeGitSha: null, baseCommit: null });

  const signal = await stream.next();
  assert.equal(signal?.event, 'change');
  assert.equal(signal?.data, page);
});

for (const [page, ends] of [['/workloads', false], ['/runs/run-01', true], ['/runs/run-01/transcript', true]] as const) {
  test(`given ${page} rendered while a low disk holds new work, when 10% is free again, then the stream emits a change signal${ends ? ' and then done' : ''}`, async (t) => {
    let free = 0.09;
    const { app, writer } = dashboard(t, () => ({ space: free, inodes: 1 }));
    writer.runs.insertRun(sampleRun());
    const version = await renderedVersion(app, page);
    assert.notEqual(version, undefined);
    const stream = await streamEvents(t, app, page, version);
    const signal = stream.next();
    assert.equal(await Promise.race([signal, sleep(20 * CHECK_INTERVAL_MS, 'quiet')]), 'quiet');

    free = 0.1;

    assert.equal((await signal)?.event, 'change');
    if (!ends) return;
    assert.equal((await stream.next())?.event, 'done');
    assert.equal(await stream.next(), null);
  });
}

test('given an open Box tab and a sampler that has stopped, when the last sample turns more than 5 minutes old, then a change is signalled', async (t) => {
  let now = Date.parse('2026-10-17T12:00:00.000Z');
  const { app, writer } = dashboard(t, undefined, () => new Date(now));
  writer.box.recordSample({
    sampledAt: new Date(now - 4 * 60_000).toISOString(),
    workloadMemory: { usedBytes: 1, limitBytes: null },
    memory: null,
    cpuTotals: null,
    cpu: null,
    nixMemoryBytes: null,
    killTotals: null,
    killedCommands: 0,
    killedBuilds: 0,
    cpus: null,
    disk: null,
  });
  const page = '/insights?tab=box';
  const events = await streamEvents(t, app, page, await renderedVersion(app, page));

  now += 2 * 60_000;

  assert.deepEqual(await events.next(), { event: 'change', data: page });
});
