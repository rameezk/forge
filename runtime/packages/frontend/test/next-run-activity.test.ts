import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store, transcriptLine, type HarnessEvent, type RunRecord } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';

const usage = { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

const say = (text: string, timestamp?: string): HarnessEvent =>
  ({ type: 'message', role: 'assistant', text, usage, generationId: null, ...(timestamp === undefined ? {} : { timestamp }) }) as HarnessEvent;

const think = (thinking: string): HarnessEvent => ({ type: 'message', role: 'assistant', text: '', thinking, usage, generationId: null }) as HarnessEvent;

const prompt = (text: string): HarnessEvent => ({ type: 'message', role: 'user', text, usage, generationId: null }) as HarnessEvent;

const call = (id: string, command: string): HarnessEvent => ({ type: 'tool_call', id, name: 'bash', arguments: { command } });

const answer = (id: string, text: string, isError = false): HarnessEvent => ({ type: 'tool_result', id, isError, text });

const spawn = (id: string, task: string): HarnessEvent => ({ type: 'tool_call', id, name: 'subagent', arguments: { task } });

const within = (event: HarnessEvent, subagent: string): HarnessEvent => ({ ...event, subagent }) as HarnessEvent;

const pageOf = async (events: HarnessEvent[], path = '/next/runs/run-01', run: Partial<RunRecord> = {}): Promise<string> => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-transcripts-'));
  writeFileSync(join(dir, 'run-01.jsonl'), events.map(transcriptLine).join(''));
  const store = Store.open(':memory:');
  store.runs.insertRun(runRecord({ id: 'run-01', transcriptRef: 'run-01.jsonl', ...run }));
  const response = await appOver(store, dir).request(path);
  assert.equal(response.status, 200, path);
  return response.text();
};

const activityOf = (body: string): string => body.match(/<section[^>]*\sdata-activity[\s>][\s\S]*?<\/section>/)?.[0] ?? '';

const rowsOf = (body: string): string[] => activityOf(body).match(/<li[^>]*\sdata-activity-row[\s>][\s\S]*?<\/li>/g) ?? [];

const linksIn = (markup: string): [string, string][] =>
  [...markup.matchAll(/<a\s[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((match) => [textOf(match[2]!), match[1]!]);

test('given a transcript of messages, thinking and tool calls, when its run page is opened under /next, then the recent activity lists them newest first with each message in full', async () => {
  const body = await pageOf([
    prompt('Build the ticket.\n\nRead it first.'),
    say('Looking at the build.\nThen the tests.', '2026-09-21T10:00:05.000Z'),
    think('Weighing the options\nmore thought'),
    call('c1', 'echo fine'),
    answer('c1', 'fine'),
    call('c2', 'cat missing'),
    answer('c2', 'no such file', true),
  ]);

  assert.match(textOf(activityOf(body)), /^Recent activity newest first /);
  assert.deepEqual(rowsOf(body).map((row) => textOf(row)), [
    'bash cat missing error',
    'bash echo fine',
    'Thinking Weighing the options more thought',
    '10:00:05 Looking at the build. Then the tests.',
    'Prompt Build the ticket. Read it first.',
  ]);
  assert.deepEqual(rowsOf(body).map((row) => row.match(/data-kind="([^"]*)"/)?.[1]), ['tool', 'tool', 'thinking', 'assistant', 'prompt']);
});

test('given a run with more events than the recent activity shows, when its run page is opened under /next, then it lists the latest 50, each linking to its event in the full transcript, which it also links to', async () => {
  const body = await pageOf(Array.from({ length: 60 }, (_, index) => say(`step ${index + 1}`)));

  const rows = rowsOf(body);
  assert.equal(rows.length, 50);
  assert.deepEqual([textOf(rows[0]!), textOf(rows[49]!)], ['step 60', 'step 11']);
  assert.deepEqual(linksIn(rows[0]!), [['step 60', '/next/runs/run-01/transcript#event-59']]);
  assert.ok(linksIn(activityOf(body)).some(([label, href]) => label === 'Open full transcript' && href === '/next/runs/run-01/transcript'));
  assert.doesNotMatch(body, /data-transcript=|data-message=/);
});

test('given a workload with a failed tool call, when its run page is opened under /next, then the recent activity links to the errors in the full transcript, and otherwise it does not', async () => {
  const firstError = async (isError: boolean) => linksIn(activityOf(await pageOf([call('c1', 'cat missing'), answer('c1', 'no such file', isError)]))).filter(([label]) => label === 'First error');

  assert.deepEqual(await firstError(true), [['First error', '/runs/run-01/transcript?show=errors']]);
  assert.deepEqual(await firstError(false), []);
});

test('given a subagent that narrated, when its run page is opened under /next, then its row shows its task and its latest narration', async () => {
  const body = await pageOf([
    spawn('call_a', 'Review the change'),
    within(say('Reading the diff.'), 'call_a'),
    within(say('Checking the tests.\nAll of them.'), 'call_a'),
  ], undefined, { status: 'running', endTime: null });

  assert.deepEqual(rowsOf(body).map((row) => textOf(row)), ['subagent Review the change Checking the tests. All of them.']);
});

test('given a workload with no transcript, when its run page is opened under /next, then the recent activity says none was captured and links to no transcript', async () => {
  const activity = activityOf(await pageOf([], undefined, { transcriptRef: null }));

  assert.match(textOf(activity), /No transcript captured\./);
  assert.deepEqual(linksIn(activity), []);
});

test('given a run page in both UIs, when they are opened, then both list the same events', async () => {
  const events = [say('one'), think('two'), call('c1', 'echo'), answer('c1', 'echo'), spawn('call_a', 'Review'), within(say('Reading.'), 'call_a')];
  const eventsLinked = (body: string): string[] => [...body.matchAll(/<li[^>]*-(?:widget|activity)-row[^>]*>\s*<a\s+href="([^"]*)"/g)].map((match) => match[1]!);

  const next = eventsLinked(await pageOf(events));

  assert.equal(next.length, 4);
  assert.deepEqual(next, eventsLinked(await pageOf(events, '/runs/run-01')).map((href) => `/next${href}`));
});

test("given a running workload's page open under /next, when it writes a new event, then a live update is signalled", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-transcripts-'));
  writeFileSync(join(dir, 'run-01.jsonl'), transcriptLine(say('one')));
  const store = Store.open(':memory:');
  store.runs.insertRun(runRecord({ id: 'run-01', transcriptRef: 'run-01.jsonl', status: 'running', endTime: null }));
  const app = appOver(store, dir, { checkIntervalMs: 5 });
  const loaded = await (await app.request('/next/runs/run-01')).text();
  const version = /<span id="live"[^>]* data-version="([^"]*)"/.exec(loaded)![1]!.replaceAll('&quot;', '"');
  const events = (await app.request(`/events?page=%2Fnext%2Fruns%2Frun-01&version=${encodeURIComponent(version)}`)).body!.getReader();
  t.after(() => events.cancel());
  const signalled = Promise.race([events.read().then(({ value }) => new TextDecoder().decode(value)), sleep(2000, 'quiet', { ref: false })]);

  appendFileSync(join(dir, 'run-01.jsonl'), transcriptLine(say('two')));

  assert.match(await signalled, /^event: change\ndata: \/next\/runs\/run-01\n/);
});

test('given a very long message and subagent narration, when the run page is opened under /next, then each row carries only far more than three lines can show', async () => {
  const long = 'x'.repeat(50_000);

  const body = await pageOf([say(long), spawn('call_a', 'Review'), within(say(long), 'call_a')]);

  assert.deepEqual(rowsOf(body).map((row) => row.match(/x{10,}/)?.[0].length), [2000, 2000]);
});

test('given a very long tool argument and subagent task, when the run page is opened under /next, then each row carries only far more than a line can show', async () => {
  const long = 'x'.repeat(50_000);

  const body = await pageOf([call('c1', long), answer('c1', 'ok'), spawn('call_a', long)]);

  assert.deepEqual(rowsOf(body).map((row) => row.match(/x{10,}/g)!.map((run) => run.length)), [[2000, 2000], [2000, 2000]]);
});

test('given a compaction, when the run page is opened under /next, then its row does not repeat its kind', async () => {
  const body = await pageOf([{ type: 'compaction', summary: null, error: 'out of room' } as HarnessEvent]);

  assert.deepEqual(rowsOf(body).map((row) => textOf(row)), ['Compaction failed: out of room error']);
});
