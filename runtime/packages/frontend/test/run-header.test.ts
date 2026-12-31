import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '@forge/shared';
import type { RunRecord } from '@forge/shared';
import { createApp, FileTranscriptSource } from '../src/index.ts';
import { openingTag, textOf, tile, tileValue } from './html.ts';

const sampleRun = (overrides: Partial<RunRecord> = {}): RunRecord => ({
  id: 'run-01',
  worker: 'builder',
  harness: 'pi',
  model: 'z-ai/glm-5',
  reasoningEffort: 'high',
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
  cacheReadTokens: 800,
  cacheWriteTokens: 200,
  transcriptRef: null,
  sessionId: null,
  error: null,
  ticket: { repository: 'forge', number: 381, url: 'https://github.com/rameezk/forge/issues/381' },
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: 7200,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: { toolCalls: 12, failedToolResults: 2, retries: 1, compactions: 0 },
  ...overrides,
});

const page = async (run: Partial<RunRecord>, seed: (store: Store) => void = () => {}): Promise<string> => {
  const store = Store.open(':memory:');
  store.runs.insertRun(sampleRun(run));
  seed(store);
  const app = createApp({
    store,
    transcripts: new FileTranscriptSource(mkdtempSync(join(tmpdir(), 'forge-transcripts-'))),
    css: '',
    logo: '',
    idiomorph: '',
    client: '',
  });
  return (await app.request('/runs/run-01')).text();
};

const element = (body: string, tag: string, attribute: string): string =>
  body.match(new RegExp(`<${tag}[^>]*\\s${attribute}(?=[\\s>=])[^>]*>[\\s\\S]*?</${tag}>`))?.[0] ?? '';

const details = (body: string): string => element(body, 'details', 'data-run-details');

test('given a finished workload with a ticket and a known cost, when its run page is opened, then a one-line summary shows status, ticket, model, effort and start time and tiles show cost, duration, tokens, cache hit, tool calls and pull request', async () => {
  const body = await page({});

  const summary = element(body, 'p', 'data-summary');
  assert.match(summary, /data-status="success"/);
  assert.match(summary, /href="https:\/\/github.com\/rameezk\/forge\/issues\/381"/);
  assert.match(textOf(summary), /forge #381.*z-ai\/glm-5.*high.*2026/);
  assert.equal(textOf(tile(body, 'cost')), 'Cost $0.123400');
  assert.equal(textOf(tile(body, 'duration')), 'Duration 3m 20s timeout 2h');
  assert.equal(textOf(tile(body, 'tokens')), 'Tokens 4,200 in 850 out');
  assert.equal(textOf(tile(body, 'cache-hit')), 'Cache hit 15.4%');
  assert.equal(textOf(tile(body, 'tool-calls')), 'Tool calls 12 2 failed');
  assert.match(element(body, 'div', 'data-tile="pull-request"'), /Pull request/);
  assert.doesNotMatch(body.replace(details(body), ''), /Harness/);
});

test('given workloads whose cost is pending, estimated, unconfirmed and subscription, when each run page is opened, then the cost tile carries the badges and the list-price equivalent', async () => {
  const pending = await page({ costStatus: 'pending', costUsd: 0.5 });
  const estimated = await page({ costEstimated: true });
  const unconfirmed = await page({ costStatus: 'unconfirmed' });
  const subscription = await page({ costStatus: 'subscription', costUsd: 0 }, (store) => {
    store.runs.recordGeneration({
      runId: 'run-01',
      generationId: 'g1',
      subagent: null,
      kind: 'message',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      estimatedCostUsd: null,
      listPriceEquivalentUsd: 0.25,
      createdAt: '2026-09-21T10:00:01.000Z',
    });
  });

  assert.match(tile(pending, 'cost'), /data-badge="pending"/);
  assert.match(tile(estimated, 'cost'), /data-badge="estimated"/);
  assert.match(tile(unconfirmed, 'cost'), /data-badge="unconfirmed"/);
  assert.match(tile(subscription, 'cost'), /data-badge="subscription"/);
  assert.match(textOf(element(tile(subscription, 'cost'), 'span', 'data-list-price-equivalent')), /\$0\.250000/);
});

test('given a finished workload, when its run page is opened, then Run details is open on wide screens and holds harness, config, providers, breakdown, skills, counters and downloads', async () => {
  const body = await page({ costStatus: 'subscription', costUsd: 0 });

  const section = details(body);
  assert.match(openingTag(section), /\sopen[\s>]/);
  assert.match(openingTag(section), /\sdata-collapsed-on-phone[\s>]/);
  assert.match(textOf(section), /Run details/);
  for (const term of ['Harness', 'Config', 'Providers', 'Cache', 'Retries', 'Compactions']) {
    assert.match(textOf(section), new RegExp(term));
  }
  assert.match(section, /data-harness/);
});

const REPORT = 'The build could not finish.\n\nRan `npm test` and it exited 1.\n\n<script>alert(1)</script>';

const dispatchFailed = (store: Store, detail: string): void => {
  const start = store.workloads.startDispatch(
    { repository: 'forge', number: 381, url: 'https://github.com/rameezk/forge/issues/381' },
    'run-01',
    '2026-09-21T10:00:00.000Z',
    10,
    null,
  );
  assert.ok('started' in start);
  store.workloads.endDispatch(start.started, { state: 'failed', reason: 'no-pull-request', detail }, '2026-09-21T10:03:20.000Z');
};

const reasonOf = (body: string): string => element(body, 'details', 'data-reason');

test('given a failed ticket run whose reason is a multi-paragraph report, when its run page is opened, then the header holds no reason text and a collapsed block below the meta line shows the label and the first line in the failed tone', async () => {
  const body = await page({}, (store) => dispatchFailed(store, REPORT));

  const header = element(body, 'header', 'data-run-head');
  const block = reasonOf(header);
  assert.doesNotMatch(header, /data-outcome-text/);
  assert.ok(header.indexOf('data-summary') < header.indexOf('data-reason'));
  assert.doesNotMatch(openingTag(block), /\sopen[\s>]/);
  assert.match(openingTag(block), /bg-error-soft/);
  assert.match(block, /<summary[^>]*\btruncate\b/);
  assert.match(textOf(element(block, 'summary', 'data-reason-summary')), /^No pull request\s*: The build could not finish\.$/);
});

test('given a failed ticket run whose reason is a report, when the reason block is read, then the full report is rendered markdown with its HTML escaped', async () => {
  const body = await page({}, (store) => dispatchFailed(store, REPORT));

  const block = reasonOf(body);
  assert.match(block, /<code>npm test<\/code>/);
  assert.doesNotMatch(block, /`/);
  assert.match(block, /<p>The build could not finish\.<\/p>/);
  assert.match(block, /&lt;script&gt;/);
  assert.doesNotMatch(block, /<script>/);
});

test('given a ticket run that errored, when its run page is opened, then the error shows only in the reason block and no separate run error box exists', async () => {
  const body = await page({ status: 'error', error: 'provider exploded' }, (store) => dispatchFailed(store, 'provider exploded'));

  assert.equal(body.split('provider exploded').length - 1, 2);
  assert.doesNotMatch(body, /data-run-error/);
  assert.match(reasonOf(body), /provider exploded/);
});

test('given a manual run that errored, when its run page is opened, then the reason block shows the run error', async () => {
  const body = await page({ status: 'error', error: 'harness exited', ticket: null });

  assert.equal(textOf(element(reasonOf(body), 'summary', 'data-reason-summary')), 'harness exited');
  assert.match(openingTag(reasonOf(body)), /bg-error-soft/);
  assert.doesNotMatch(body, /data-run-error/);
});

test('given a run that stopped at its budget and an interrupted one, when their run pages are opened, then the reason block is in the warning tone and the Stopped at notice still shows above Run details', async () => {
  const exceeded = await page({ status: 'exceeded', exceededLimit: 'budget', maxCostUsd: 0.1, error: 'stopped at its budget', ticket: null });
  const interrupted = await page({ status: 'interrupted', error: 'runner stopped without finishing', ticket: null });

  assert.match(openingTag(reasonOf(exceeded)), /bg-warning-soft/);
  assert.doesNotMatch(openingTag(reasonOf(exceeded)), /bg-error-soft/);
  assert.match(element(exceeded, 'p', 'data-exceeded'), /Stopped at/);
  assert.ok(exceeded.indexOf('data-exceeded') < exceeded.indexOf('data-run-details'));
  assert.match(openingTag(reasonOf(interrupted)), /bg-warning-soft/);
});

test('given a run that errored while its dispatch is done, when its run page is opened, then the reason block is in the failed tone and an empty error shows no block', async () => {
  const done = await page({ status: 'error', error: 'provider exploded' }, (store) => {
    const start = store.workloads.startDispatch({ repository: 'forge', number: 381, url: 'https://github.com/rameezk/forge/issues/381' }, 'run-01', '2026-09-21T10:00:00.000Z', 10, null);
    assert.ok('started' in start);
    store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: 302, url: 'https://github.com/rameezk/forge/pull/302' } }, '2026-09-21T10:03:20.000Z');
  });
  const empty = await page({ status: 'error', error: '  ', ticket: null });

  assert.match(openingTag(reasonOf(done)), /bg-error-soft/);
  assert.doesNotMatch(openingTag(reasonOf(done)), /bg-success-soft/);
  assert.doesNotMatch(empty, /data-reason/);
});

test('given a finished workload, when its run page is opened, then the Run details chevron rotates when its disclosure opens', async () => {
  const body = await page({});

  assert.match(element(details(body), 'summary', 'class'), /\[\[open\]&gt;&amp;\]:before:rotate-90/);
});

test('given a workload with calls, one of them a cache miss, when its run page is opened, then Trace is collapsed and its summary shows the count, total cost, cache hit rate and a miss badge', async () => {
  const body = await page({}, (store) => {
    [
      { cacheRead: 0, cacheWrite: 1000 },
      { cacheRead: 1000, cacheWrite: 100 },
      { cacheRead: 100, cacheWrite: 1200 },
    ].forEach(({ cacheRead, cacheWrite }, index) => {
      store.runs.recordGeneration({
        runId: 'run-01',
        generationId: `g${index}`,
        subagent: null,
        kind: 'message',
        usage: { inputTokens: 0, outputTokens: 10, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite },
        estimatedCostUsd: 0.01,
        createdAt: `2026-09-21T10:00:0${index + 1}.000Z`,
      });
    });
  });

  const section = element(body, 'details', 'data-trace-section');
  assert.doesNotMatch(openingTag(section), /\sopen[\s>]/);
  const summary = element(section, 'summary', 'data-trace-summary');
  assert.match(textOf(summary), /Trace 3 calls \$0\.030000 \d+(\.\d+)?% cache hit/);
  assert.match(summary, /data-badge="cache-miss"/);
  assert.match(section, /data-trace(?=[\s>])/);
});

test('given a workload with a call that missed the cache, when its run page is opened, then the cache hit tile counts the miss', async () => {
  const body = await page({}, (store) => {
    [1000, 0].forEach((cacheRead, index) => {
      store.runs.recordGeneration({
        runId: 'run-01',
        generationId: `g${index}`,
        subagent: null,
        kind: 'message',
        usage: { inputTokens: 0, outputTokens: 10, cacheReadTokens: cacheRead, cacheWriteTokens: 100 },
        estimatedCostUsd: 0.01,
        createdAt: `2026-09-21T10:00:0${index + 1}.000Z`,
      });
    });
  });

  assert.match(textOf(tile(body, 'cache-hit')), /1 miss$/);
});

test('given an unconfirmed workload whose every generation billing gave up on, when its run page is opened, then the cost tile shows nothing billed beside the unconfirmed estimate, not a bare zero', async () => {
  const body = await page({ costStatus: 'unconfirmed', costUsd: 0, unconfirmedEstimateUsd: 0.36 });

  assert.match(textOf(tile(body, 'cost')), /\$0\.000000 billed \+ ~\$0\.360000 unconfirmed estimate/);
  assert.match(tile(body, 'cost'), /data-badge="unconfirmed"/);
});

test('given a workload with no calls, when its run page is opened, then there is no Trace section', async () => {
  assert.doesNotMatch(await page({}), /data-trace-section/);
});

const seedGeneration = (store: Store, generationId: string, givenUpBecause?: string): void => {
  store.runs.recordGeneration({
    runId: 'run-01',
    generationId,
    subagent: null,
    kind: 'message',
    usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
    estimatedCostUsd: null,
    ...(givenUpBecause === undefined ? {} : { givenUpBecause }),
    createdAt: '2026-09-21T10:01:00.000Z',
  });
};

test('given a workload with a generation given up for a non-OpenRouter id, when its run page is opened, then a warning says the harness returned ids that cannot be billed and the unconfirmed badge gives that reason', async () => {
  const body = await page({ costStatus: 'unconfirmed' }, (store) =>
    seedGeneration(store, 'msg_01', '"msg_01" is not an OpenRouter generation id'),
  );

  const warning = element(body, 'p', 'data-unbillable-ids');
  assert.match(warning, /bg-warning-soft/);
  assert.match(textOf(warning), /returned ids that cannot be billed/);
  const badge = element(body, 'span', 'data-badge="unconfirmed"');
  assert.match(badge, /title="[^"]*cannot be billed/);
});

test('given a workload whose only given-up generation has no id, or a subscription workload with req_ ids, when its run page is opened, then no unbillable-ids warning is shown', async () => {
  const unnamed = await page({ costStatus: 'unconfirmed' }, (store) =>
    store.runs.recordGeneration({
      runId: 'run-01',
      generationId: null,
      subagent: null,
      kind: 'message',
      usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
      estimatedCostUsd: null,
      createdAt: '2026-09-21T10:01:00.000Z',
    }),
  );
  const subscription = await page({ costStatus: 'subscription', costUsd: 0 }, (store) =>
    seedGeneration(store, 'req_01'),
  );

  assert.equal(element(unnamed, 'p', 'data-unbillable-ids'), '');
  assert.equal(element(subscription, 'p', 'data-unbillable-ids'), '');
});

test('given a run that carries an unrecognized model warning, when its run page is opened, then a warning callout names the model, says the pinned Claude Code does not recognize it and that the run may have had a smaller context window and output limit', async () => {
  const body = await page({ unrecognizedModel: 'claude-sonnet-9-9' });

  const callout = element(body, 'p', 'data-unrecognized-model');
  assert.match(callout, /bg-warning-soft/);
  assert.match(textOf(callout), /claude-sonnet-9-9/);
  assert.match(textOf(callout), /pinned Claude Code does not recognize/);
  assert.match(textOf(callout), /smaller context window and output limit/);
});

test('given a run without an unrecognized model warning, when its run page is opened, then no such callout is shown', async () => {
  const body = await page({});

  assert.equal(element(body, 'p', 'data-unrecognized-model'), '');
});

test('given a run page, when it is opened, then the back link, title and summary sit in a header spanning both columns above the figures and the transcript', async () => {
  const body = await page({});

  const header = element(body, 'header', 'data-run-head');
  assert.match(openingTag(header), /\blg:col-span-2\b/);
  assert.match(header, /href="\/workloads"/);
  assert.match(header, /<h1/);
  assert.match(header, /data-summary/);
  const figures = element(body, 'div', 'data-figures');
  assert.doesNotMatch(figures, /<h1|data-summary|href="\/workloads"/);
});

test('given a run with no recorded tool calls and no pull request, when its page is requested, then both stat values use the muted italic empty style', async () => {
  const body = await page({ counters: null });

  for (const [name, text] of [['tool-calls', 'not recorded'], ['pull-request', 'none']] as const) {
    const value = tileValue(body, name);
    assert.equal(textOf(value), text);
    assert.match(value, /<span class="font-normal italic text-muted">/);
  }
});

const SPEC = { number: 380, title: 'Runs show what is being built', url: 'https://github.com/rameezk/forge/issues/380' };

const startedDispatch = (store: Store, run: RunRecord, title: string, spec: typeof SPEC | null): number => {
  const start = store.workloads.startDispatch(run.ticket!, run.id, run.startTime, 1, null, { title, spec });
  assert.ok('started' in start);
  return start.started;
};

const dispatchedAs =
  (title: string, spec: typeof SPEC | null) =>
  (store: Store): void => {
    startedDispatch(store, sampleRun(), title, spec);
  };

const heading = (body: string): string => textOf(body.match(/<h1[^>]*>[\s\S]*?<\/h1>/)?.[0] ?? '');

const tabTitle = (body: string): string => textOf(body.match(/<title>[\s\S]*?<\/title>/)?.[0] ?? '');

test('given a dispatch saved with a ticket title and a spec, when its run page is opened, then the heading and the tab show the ticket title, the line below links to the spec and the summary names the worker', async () => {
  const body = await page({}, dispatchedAs('Head a run page with its ticket title', SPEC));

  assert.equal(heading(body), 'Head a run page with its ticket title');
  assert.equal(tabTitle(body), 'Head a run page with its ticket title | Forge');
  const line = element(body, 'p', 'data-ticket-spec');
  assert.equal(textOf(line), 'Spec #380 Runs show what is being built');
  assert.match(line, /href="https:\/\/github.com\/rameezk\/forge\/issues\/380"/);
  assert.match(body, /<\/h1>\s*<p[^>]*data-ticket-spec/);
  assert.match(textOf(element(body, 'p', 'data-summary')), /worker builder/);
});

test('given a dispatch whose spec and ticket titles are identical and one whose ticket has no spec, when each run page is opened, then the first shows only the spec number, the second has no spec line and both are headed by the ticket title', async () => {
  const identical = await page({}, dispatchedAs(SPEC.title, SPEC));
  const specless = await page({}, dispatchedAs('A ticket without a spec', null));

  assert.equal(heading(identical), SPEC.title);
  assert.equal(textOf(element(identical, 'p', 'data-ticket-spec')), 'Spec #380');
  assert.equal(heading(specless), 'A ticket without a spec');
  assert.doesNotMatch(specless, /data-ticket-spec/);
});

test('given a workload with no saved ticket title, when its run page is opened, then the heading is the worker\'s name, there is no spec line and the summary does not repeat the worker', async () => {
  const body = await page({});

  assert.equal(heading(body), 'builder');
  assert.equal(tabTitle(body), 'builder | Forge');
  assert.doesNotMatch(body, /data-ticket-spec/);
  assert.doesNotMatch(textOf(element(body, 'p', 'data-summary')), /worker/);
});

const PULL_REQUEST = { repository: 'forge', number: 489, url: 'https://github.com/rameezk/forge/pull/489' };

const openedByDispatch = (store: Store): void => {
  const run = sampleRun({ id: 'dispatched' });
  store.runs.insertRun(run);
  const dispatch = startedDispatch(store, run, 'Carry one name across a ticket', SPEC);
  store.workloads.endDispatch(dispatch, { state: 'done', pullRequest: PULL_REQUEST }, run.endTime!);
};

const revisionOf = (store: Store, runId: string, number: number = PULL_REQUEST.number): void => {
  store.workloads.startRevision({ ...PULL_REQUEST, number }, [], runId, '2026-09-21T11:00:00.000Z', 1);
};

const conflictResolutionOf = (store: Store, runId: string): void => {
  store.workloads.startConflictResolution(PULL_REQUEST, [], runId, '2026-09-21T11:00:00.000Z', 1, { headSha: 'head', defaultSha: 'default' });
};

const kind = (body: string): string => textOf(element(body, 'span', 'data-workload-kind'));

test('given a revision and a conflict resolution of a pull request a dispatch opened, when each run page is opened, then each is headed by the dispatch\'s title with its spec line and keeps its own kind label', async () => {
  const pages = await Promise.all(
    [revisionOf, conflictResolutionOf].map((later) =>
      page({}, (store) => {
        openedByDispatch(store);
        later(store, 'run-01');
      }),
    ),
  );

  for (const body of pages) {
    assert.equal(heading(body), 'Carry one name across a ticket');
    assert.equal(tabTitle(body), 'Carry one name across a ticket | Forge');
    assert.equal(textOf(element(body, 'p', 'data-ticket-spec')), 'Spec #380 Runs show what is being built');
  }
  assert.deepEqual(pages.map(kind), ['revision', 'conflict resolution']);
});

test('given a diagnosis of a dispatch and one of a revision of its pull request, when each run page is opened, then each is headed by the dispatch\'s title with its spec line and keeps the diagnosis label', async () => {
  const ofDispatch = await page({}, (store) => {
    openedByDispatch(store);
    store.diagnoses.startDiagnosis('dispatched', 'run-01', '2026-09-21T12:00:00.000Z');
  });
  const ofRevision = await page({}, (store) => {
    openedByDispatch(store);
    revisionOf(store, 'revised');
    store.diagnoses.startDiagnosis('revised', 'run-01', '2026-09-21T12:00:00.000Z');
  });

  for (const body of [ofDispatch, ofRevision]) {
    assert.equal(heading(body), 'Carry one name across a ticket');
    assert.equal(tabTitle(body), 'Carry one name across a ticket | Forge');
    assert.equal(textOf(element(body, 'p', 'data-ticket-spec')), 'Spec #380 Runs show what is being built');
    assert.equal(kind(body), 'diagnosis');
  }
});

test('given a revision of a pull request a dispatch opened and one of a pull request forge did not open, when each run page is opened, then the first is headed by the saved title and the second by the worker\'s name with no spec line', async () => {
  const [opened, unopened] = await Promise.all(
    [PULL_REQUEST.number, 120].map((number) =>
      page({}, (store) => {
        openedByDispatch(store);
        revisionOf(store, 'run-01', number);
      }),
    ),
  );

  assert.equal(heading(opened!), 'Carry one name across a ticket');
  assert.equal(heading(unopened!), 'builder');
  assert.equal(tabTitle(unopened!), 'builder | Forge');
  assert.doesNotMatch(unopened!, /data-ticket-spec/);
  assert.equal(kind(unopened!), 'revision');
});

test('given a revision with a ticket, when its run page is opened, then the ticket and the pull request read as separate words', async () => {
  const body = await page({}, (store) => {
    openedByDispatch(store);
    revisionOf(store, 'run-01');
  });

  const rendered = element(body, 'p', 'data-summary').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  assert.match(rendered, /forge #381 forge PR #489/);
});

const figureTiles = (body: string): string[] =>
  ['peak-memory', 'cpus-busy', 'killed-commands'].map((name) => textOf(tile(body, name)));

test('given an ended workload with figures, when its run page is opened, then it shows its highest memory reading, average CPUs busy, CPU time and killed commands', async () => {
  const body = await page({}, (store) => {
    store.runs.recordFigures('run-01', { memoryBytes: 1.5 * 1024 ** 3, cpuTimeUsec: 100_000_000, killedCommands: 0 });
    store.runs.recordFigures('run-01', { memoryBytes: 512 * 1024 ** 2, cpuTimeUsec: 300_000_000, killedCommands: 1 });
  });

  assert.deepEqual(figureTiles(body), ['Peak memory 1.5 GiB', 'CPUs busy 1.50 5m 0s CPU time', 'Killed commands 1 out of memory']);
});

test('given a workload that used less than a GiB, when its run page is opened, then its peak memory is not rounded away', async () => {
  const body = await page({}, (store) => store.runs.recordFigures('run-01', { memoryBytes: 40 * 1024 ** 2, cpuTimeUsec: 400_000, killedCommands: 0 }));

  assert.deepEqual(figureTiles(body), ['Peak memory 40 MiB', 'CPUs busy &lt;0.01 400ms CPU time', 'Killed commands 0 out of memory']);
});

test('given a workload still running, when its run page is opened, then its average is over the time up to its last heartbeat', async () => {
  const body = await page({ status: 'running', endTime: null, aliveAt: '2026-09-21T10:01:40.000Z' }, (store) =>
    store.runs.recordFigures('run-01', { memoryBytes: 1024 ** 3, cpuTimeUsec: 50_000_000, killedCommands: 0 }),
  );

  assert.equal(textOf(tile(body, 'cpus-busy')), 'CPUs busy 0.50 50s CPU time');
});

test('given a run recorded before figures were, when its page is opened, then they say they were not recorded rather than zero', async () => {
  const body = await page({});

  assert.deepEqual(figureTiles(body), ['Peak memory not recorded', 'CPUs busy not recorded', 'Killed commands not recorded']);
});

test('given a running workload with no reading yet, when its page is opened, then its figures are pending', async () => {
  const body = await page({ status: 'running', endTime: null });

  assert.deepEqual(figureTiles(body), ['Peak memory pending', 'CPUs busy pending', 'Killed commands pending']);
});
