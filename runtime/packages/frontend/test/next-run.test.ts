import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store, type RunRecord } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';

const NOW = '2026-09-21T14:00:00.000Z';
const STARTED = '2026-09-21T10:00:00.000Z';
const TICKET = { repository: 'forge', number: 381, url: 'https://github.com/rameezk/forge/issues/381' };

const sampleRun = (fields: Partial<RunRecord> = {}): RunRecord =>
  runRecord({ id: 'run-01', worker: 'builder', startTime: STARTED, endTime: '2026-09-21T12:00:00.000Z', ticket: TICKET, ...fields });

const storeWith = (run: Partial<RunRecord> = {}): Store => {
  const store = Store.open(':memory:');
  store.runs.insertRun(sampleRun(run));
  return store;
};

const dispatchOf = (store: Store, end?: { state: 'failed'; reason: 'exceeded'; detail: string }, title: Parameters<Store['workloads']['startDispatch']>[5] = undefined): void => {
  const start = store.workloads.startDispatch(TICKET, 'run-01', STARTED, 10, null, title);
  assert.ok('started' in start);
  if (end !== undefined) store.workloads.endDispatch(start.started, end, '2026-09-21T12:00:00.000Z');
};

const SOON = '2026-09-21T10:00:30.000Z';

const pageOf = async (store: Store, now: string = NOW, path = '/next/runs/run-01'): Promise<string> => {
  const response = await appOver(store, undefined, { clock: () => new Date(now) }).request(path);
  assert.equal(response.status, 200, path);
  return response.text();
};

const element = (body: string, tag: string, attribute: string): string =>
  body.match(new RegExp(`<${tag}[^>]*\\s${attribute}(?=[\\s>=])[^>]*>[\\s\\S]*?</${tag}>`))?.[0] ?? '';

const cardOf = (body: string): string => element(body, 'section', 'data-outcome-card');

test('given a dispatch that reached its timeout, when its run page is opened under /next, then it leads with a card that says the outcome, kind, duration, timeout and failure reason', async () => {
  const store = storeWith({ status: 'exceeded', exceededLimit: 'timeout', timeoutSeconds: 7200 });
  dispatchOf(store, { state: 'failed', reason: 'exceeded', detail: 'its 2h timeout' });

  const body = await pageOf(store);

  const card = cardOf(body);
  assert.equal(textOf(element(card, 'p', 'data-outcome-sentence')), 'Failed a dispatch after 2h 0m , with a 2h timeout. exceeded');
  assert.equal(textOf(element(card, 'summary', 'data-reason-summary')), 'Exceeded : its 2h timeout');
  const main = body.slice(body.indexOf('<main'));
  assert.ok(main.includes('data-outcome-card'));
  assert.ok(main.indexOf('data-outcome-card') < main.indexOf('data-tiles'));
});

test('given a running dispatch, when its run page is opened under /next, then the card says how long it has run so far', async () => {
  const store = storeWith({ status: 'running', endTime: null, aliveAt: SOON, timeoutSeconds: 18000 });
  dispatchOf(store);

  const card = cardOf(await pageOf(store, SOON));

  assert.equal(textOf(element(card, 'p', 'data-outcome-sentence')), 'Running a dispatch for 30s , with a 5h timeout.');
  assert.match(card, new RegExp(`data-elapsed-since="${STARTED}">30s<`));
});

test('given a run with no dispatch, revision or conflict resolution, when its run page is opened under /next, then the card leads with its run status', async () => {
  const card = cardOf(await pageOf(storeWith({ ticket: null })));

  assert.equal(textOf(element(card, 'p', 'data-outcome-sentence')), 'Success : a run after 2h 0m .');
});

test('given no such run, when it is requested under /next, then there is no page', async () => {
  assert.equal((await appOver(Store.open(':memory:')).request('/next/runs/absent')).status, 404);
});

const meterOf = (body: string, name: string): string => body.match(new RegExp(`<div[^>]*\\sdata-meter="${name}"[^>]*>\\s*<span[^>]*></span>\\s*</div>`))?.[0] ?? '';

const tileOf = (body: string, name: string): string => body.match(new RegExp(`<div[^>]*\\sdata-tile="${name}"[\\s\\S]*?(?=<div[^>]*\\sdata-tile="|</section>)`))?.[0] ?? '';

test('given a running workload whose worker has a budget and a timeout, when its run page is opened under /next, then its cost and duration each show a meter against its limit', async () => {
  const store = storeWith({ status: 'running', endTime: null, aliveAt: '2026-09-21T10:30:00.000Z', costStatus: 'pending', costUsd: 0.73, maxCostUsd: 5, timeoutSeconds: 7200 });

  const body = await pageOf(store, '2026-09-21T10:30:00.000Z');

  assert.match(meterOf(body, 'cost'), /role="meter" aria-label="Cost against the \$5 budget" aria-valuemin="0" aria-valuemax="5" aria-valuenow="0\.73"/);
  assert.match(meterOf(body, 'cost'), /width: 14\.6%/);
  assert.match(textOf(tileOf(body, 'cost')), /15% of a \$5 budget/);
  assert.match(meterOf(body, 'duration'), /role="meter" aria-label="Duration against the 2h timeout" aria-valuemin="0" aria-valuemax="7200" aria-valuenow="1800"/);
  assert.match(meterOf(body, 'duration'), /width: 25%/);
  assert.match(textOf(tileOf(body, 'duration')), /25% of a 2h timeout/);
});

test('given a subscription run with a budget, when its run page is opened under /next, then its meter measures the list price the budget is checked against', async () => {
  const store = storeWith({ costStatus: 'subscription', costUsd: 0, maxCostUsd: 2 });
  store.runs.recordGeneration({ runId: 'run-01', generationId: 'g1', subagent: null, kind: 'message', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, estimatedCostUsd: null, listPriceEquivalentUsd: 3, createdAt: STARTED });

  const cost = meterOf(await pageOf(store), 'cost');

  assert.match(cost, /aria-valuemax="2" aria-valuenow="2" aria-valuetext="150% of a \$2 budget"/);
  assert.match(cost, /width: 100%/);
});

test('given a run with an unconfirmed estimate and a budget, when its run page is opened under /next, then its meter counts the estimate, as the budget does', async () => {
  const cost = meterOf(await pageOf(storeWith({ costStatus: 'unconfirmed', costUsd: 1, unconfirmedEstimateUsd: 0.5, maxCostUsd: 2 })), 'cost');

  assert.match(cost, /aria-valuenow="1\.5"/);
});

test('given a run by a worker with no budget and no timeout, when its run page is opened under /next, then neither cost nor duration shows a meter', async () => {
  const body = await pageOf(storeWith({ costUsd: 0.73 }));

  assert.notEqual(tileOf(body, 'cost'), '');
  assert.notEqual(tileOf(body, 'duration'), '');
  assert.doesNotMatch(body, /data-meter|role="meter"/);
});

const generation = (store: Store, generationId: string, listPriceEquivalentUsd: number | null): void =>
  store.runs.recordGeneration({ runId: 'run-01', generationId, subagent: null, kind: 'message', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, estimatedCostUsd: null, listPriceEquivalentUsd, createdAt: STARTED });

const measured: Partial<RunRecord> = {
  costUsd: 0.1234,
  inputTokens: 4200,
  outputTokens: 850,
  cacheReadTokens: 800,
  cacheWriteTokens: 200,
  counters: { toolCalls: 12, failedToolResults: 2, retries: 1, compactions: 0 },
};

const TILES = ['cost', 'duration', 'tokens', 'cache-hit', 'tool-calls', 'pull-request', 'peak-memory', 'cpus-busy', 'killed-commands'];

const tileTexts = (body: string): string[] =>
  TILES.map((name) => {
    const opening = body.search(new RegExp(`<div[^>]*\\sdata-tile="${name}"`));
    const tile = body.slice(opening).match(/^[\s\S]*?(?=<div[^>]*\sdata-tile="|<p [^>]*data-exceeded|<p [^>]*data-unbillable|<p [^>]*data-unrecognized|<section|<details|<\/main>)/)?.[0] ?? '';
    return opening === -1 ? `${name} is missing` : textOf(tile);
  });

const warningsOf = (body: string): string[] =>
  [...body.matchAll(/<p [^>]*\sdata-(?:exceeded|unbillable-ids|unrecognized-model)[\s\S]*?<\/p>/g)].map((match) => textOf(match[0]));

const STATES: Record<string, (store: Store) => void> = {
  'a measured run with a pull request': (store) => {
    store.runs.insertRun(sampleRun({ ...measured, ticket: TICKET }));
    const start = store.workloads.startDispatch(TICKET, 'run-01', STARTED, 10, null);
    assert.ok('started' in start);
    store.workloads.endDispatch(start.started, { state: 'done', pullRequest: { number: 400, url: 'https://github.com/rameezk/forge/pull/400' } }, '2026-09-21T12:00:00.000Z');
    store.workloads.recordPullRequest(start.started, { state: 'merged', settledAt: STARTED, rework: 2 });
    store.runs.recordFigures('run-01', { memoryBytes: 1.5 * 1024 ** 3, cpuTimeUsec: 3_600_000_000, killedCommands: 2 });
  },
  'a stopped run with ids that cannot be billed': (store) => {
    store.runs.insertRun(sampleRun({ ...measured, status: 'exceeded', exceededLimit: 'budget', maxCostUsd: 0.1, costStatus: 'unconfirmed', unconfirmedEstimateUsd: 0.02, unrecognizedModel: 'claude-next' }));
    generation(store, 'msg_1', null);
  },
  'a subscription run priced in part': (store) => {
    store.runs.insertRun(sampleRun({ costStatus: 'subscription' }));
    generation(store, 'g1', 0.25);
    generation(store, 'g2', null);
  },
  'an unconfirmed run whose cost is partly estimated': (store) => {
    store.runs.insertRun(sampleRun({ ...measured, costStatus: 'unconfirmed', costEstimated: true, unconfirmedEstimateUsd: 0.5 }));
  },
  'a run still going against a budget': (store) => {
    store.runs.insertRun(sampleRun({ status: 'running', endTime: null, aliveAt: NOW, costStatus: 'pending', costUsd: 0.5, maxCostUsd: 2, timeoutSeconds: 18000 }));
  },
  'a run still going': (store) => {
    store.runs.insertRun(sampleRun({ status: 'running', endTime: null, aliveAt: NOW, costStatus: 'pending', costUsd: 0.5 }));
  },
};

for (const [state, seed] of Object.entries(STATES)) {
  test(`given ${state}, when its run page is opened in both UIs, then both show the same figures and warnings`, async () => {
    const store = Store.open(':memory:');
    seed(store);

    const next = await pageOf(store);
    const current = await pageOf(store, NOW, '/runs/run-01');

    const withoutLimitShare = (texts: string[]): string[] => texts.map((text) => text.replace(/ \d+% of a \S+ (?:budget|timeout)/, ''));
    assert.deepEqual(withoutLimitShare(tileTexts(next)), tileTexts(current));
    assert.deepEqual(warningsOf(next), warningsOf(current));
    const links = (body: string) => [...body.matchAll(/href="(https:\/\/github\.com\/[^"]*\/pull\/\d+)"/g)].map((match) => match[1]);
    assert.deepEqual(links(next), links(current));
    assert.equal(links(next).length, state === 'a measured run with a pull request' ? 1 : 0);
  });
}

const linksIn = (markup: string): [string, string][] =>
  [...markup.matchAll(/<a\s[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((match) => [textOf(match[2]!), match[1]!]);

test('given a ticket run, when its run page is opened under /next, then it shows the title, ticket, kind, worker, model, effort and start time, and the links the current page has', async () => {
  const store = storeWith({ model: 'z-ai/glm-5', reasoningEffort: 'high' });
  dispatchOf(store, { state: 'failed', reason: 'exceeded', detail: 'its 2h timeout' }, { title: 'Queue page lists running work', spec: { number: 1158, title: 'Queue page', url: 'https://github.com/rameezk/forge/issues/1158' } });

  const body = await pageOf(store);

  const head = element(body, 'header', 'data-run-head');
  assert.equal(textOf(element(head, 'h1', 'class')), 'Queue page lists running work');
  assert.equal(textOf(element(head, 'p', 'data-ticket-spec')), 'Spec #1158 Queue page');
  const facts = element(body, 'dl', 'data-run-facts');
  assert.match(textOf(facts), /^Ticket forge #381 Kind dispatch Worker builder Model z-ai\/glm-5 Effort high Started 2026-09-21 10:00:00$/);
  const main = body.slice(body.indexOf('<main'), body.indexOf('</main>'));
  assert.deepEqual(linksIn(main), [
    ['&larr; Workloads', '/workloads'],
    ['Spec #1158 Queue page', 'https://github.com/rameezk/forge/issues/1158'],
    ['All attempts', '/tickets/forge/381'],
    ['#381', 'https://github.com/rameezk/forge/issues/381'],
    ['unknown config', '/cohorts/unknown'],
  ]);
});

test('given a manual run, when its run page is opened under /next, then its worker is the title and it is marked manual', async () => {
  const body = await pageOf(storeWith({ ticket: null }));

  assert.match(textOf(element(body, 'header', 'data-run-head')), /builder$/);
  assert.match(textOf(element(body, 'dl', 'data-run-facts')), /^Ticket manual Model model/);
});

test('given a failed run with a diagnosis, when each run is opened under /next, then the diagnosis shows with its links, leading to the other run under /next', async () => {
  const store = storeWith({ status: 'error', error: 'boom' });
  store.runs.insertRun(sampleRun({ id: 'diagnosing', ticket: null }));
  store.diagnoses.endDiagnosis(store.diagnoses.startDiagnosis('run-01', 'diagnosing', STARTED), 'done', STARTED, {
    verdict: { category: 'repository-environment', evidence: [{ turn: 3, note: 'npm was missing' }], suggestedFix: 'Add nodejs to the devShell' },
  });

  const diagnosed = element(await pageOf(store), 'section', 'data-diagnosis');
  const diagnosing = await pageOf(store, NOW, '/next/runs/diagnosing');

  assert.match(textOf(diagnosed), /Diagnosis workload .*Turn 3 npm was missing Suggested fix Add nodejs to the devShell/);
  assert.deepEqual(linksIn(diagnosed), [['workload', '/next/runs/diagnosing'], ['Turn 3', '/runs/run-01/transcript#event-2']]);
  assert.match(diagnosing, /href="\/next\/runs\/run-01"[^>]*data-diagnosis-of>run-01</);
});

test('given a run page in either UI, when the operator follows the switch, then the same run opens in the other one', async () => {
  const store = storeWith({ id: 'run 01' });

  const next = await pageOf(store, NOW, '/next/runs/run%2001');
  const current = await pageOf(store, NOW, '/runs/run%2001');

  const switchOf = (body: string) => linksIn(body.match(/<a\s[^>]*\bdata-ui-switch\b[^>]*>[\s\S]*?<\/a>/)?.[0] ?? '');
  assert.deepEqual(switchOf(current), [['Try the new UI', '/next/runs/run%2001']]);
  assert.deepEqual(switchOf(next), [['Back to the current UI', '/runs/run%2001']]);
});

test('given a finished run\'s page open under /next, when a live update is signalled, then the stream stays open and a request shows what changed', async (t) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-next-run-'));
  const writer = Store.open(join(stateDir, 'forge.db'));
  const reader = Store.open(join(stateDir, 'forge.db'));
  t.after(() => {
    writer.close();
    reader.close();
    rmSync(stateDir, { recursive: true, force: true });
  });
  writer.runs.insertRun(sampleRun());
  const app = appOver(reader, stateDir, { checkIntervalMs: 5 });
  const loaded = await (await app.request('/next/runs/run-01')).text();
  const version = /<span id="live"[^>]* data-version="([^"]*)"/.exec(loaded)![1]!.replaceAll('&quot;', '"');

  const response = await app.request(`/events?page=%2Fnext%2Fruns%2Frun-01&version=${encodeURIComponent(version)}`);
  assert.equal(response.status, 200);
  const events = response.body!.getReader();
  t.after(() => events.cancel());
  const next = () => Promise.race([events.read().then(({ value }) => new TextDecoder().decode(value)), sleep(2000, 'quiet', { ref: false })]);
  const first = next();
  writer.runs.recordFigures('run-01', { memoryBytes: 1024 ** 3, cpuTimeUsec: 1_000_000, killedCommands: 0 });

  assert.match(await first, /^event: change\ndata: \/next\/runs\/run-01\n/);
  assert.match(textOf(tileOf(await (await app.request('/next/runs/run-01')).text(), 'peak-memory')), /GiB/);
});

test('given no such run, when events are asked for its page under /next, then there is no stream', async () => {
  assert.equal((await appOver(Store.open(':memory:')).request('/events?page=%2Fnext%2Fruns%2Fabsent')).status, 404);
});

test('given limits that are said with a vowel, when the run page is opened under /next, then the card and meters say "an"', async () => {
  for (const [timeoutSeconds, maxCostUsd, timeout, budget] of [[28800, 8, 'an 8h', 'an $8'], [660, 18, 'an 11m', 'an $18'], [3600, 1.5, 'a 1h', 'a $1.50']] as const) {
    const body = await pageOf(storeWith({ timeoutSeconds, maxCostUsd }));

    assert.ok(textOf(cardOf(body)).includes(`with ${timeout} timeout`), timeout);
    assert.ok(textOf(tileOf(body, 'duration')).includes(`of ${timeout} timeout`), timeout);
    assert.ok(textOf(tileOf(body, 'cost')).includes(`of ${budget} budget`), budget);
  }
});
