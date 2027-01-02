import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Store, transcriptLine, type HarnessEvent, type RunRecord } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { linksIn, textOf } from './html.ts';

const usage = { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

const say = (text: string, extra: Record<string, unknown> = {}): HarnessEvent =>
  ({ type: 'message', role: 'assistant', text, usage, generationId: null, ...extra }) as HarnessEvent;

const call = (id: string, command: string): HarnessEvent => ({ type: 'tool_call', id, name: 'bash', arguments: { command } });

const answer = (id: string, text: string, isError = false): HarnessEvent => ({ type: 'tool_result', id, isError, text });

const mixed: HarnessEvent[] = [
  say('Build the ticket.\n\nRead it first.', { role: 'user' }),
  say('Looking at the **build**.', { timestamp: '2026-09-21T10:00:05.000Z', stopReason: 'tool_use', thinking: 'Where does it break?' }),
  say('', { thinking: 'Weighing the options\nmore thought' }),
  call('c1', 'echo <fine>'),
  answer('c1', 'fine'),
  call('c2', 'cat missing'),
  answer('c2', 'no such file', true),
  call('c3', 'sleep 60'),
  { type: 'retry', attempt: 1, maxAttempts: 3, delayMs: 2000, error: 'overloaded' },
  { type: 'compaction', reason: 'threshold', tokensBefore: 90000, tokensAfter: 20000, summary: 'What was done so far.', error: null },
  { type: 'compaction', reason: null, tokensBefore: null, tokensAfter: null, summary: null, error: 'too large' },
  say('', { error: 'the model went away' }),
  say('Carry on.', { role: 'user' }),
  { type: 'result', status: 'error', sessionId: 'sess-abc', error: 'the run failed' },
] as HarnessEvent[];

const appWith = (events: HarnessEvent[], run: Partial<RunRecord> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-transcripts-'));
  writeFileSync(join(dir, 'run-01.jsonl'), events.map(transcriptLine).join(''));
  const store = Store.open(':memory:');
  store.runs.insertRun(runRecord({ id: 'run-01', transcriptRef: 'run-01.jsonl', ...run }));
  return appOver(store, dir);
};

const pageOf = async (events: HarnessEvent[], path: string, run: Partial<RunRecord> = {}): Promise<string> => {
  const response = await appWith(events, run).request(path);
  assert.equal(response.status, 200, path);
  return response.text();
};

const NEXT = '/next/runs/run-01/transcript';

const TIMES = /<time[^>]*>[^<]*<\/time>/g;

const eventsOf = (body: string): { anchor: string; text: string; times: string[] }[] =>
  body
    .slice(0, body.indexOf('</main>'))
    .split(/<[a-z]+ id="event-/)
    .slice(1)
    .map((chunk) => {
      const markup = `<x ${chunk}`;
      return {
        anchor: chunk.slice(0, chunk.indexOf('"')),
        text: textOf(markup.replace(TIMES, ' ')).replace(/ ·/g, ''),
        times: markup.match(TIMES)?.map(textOf) ?? [],
      };
    });

test('given a run with narration, thinking and tool calls, when its full transcript is opened in both UIs, then both show the same events in the same order with the same text', async () => {
  const current = eventsOf(await pageOf(mixed, '/runs/run-01/transcript'));
  const next = await pageOf(mixed, NEXT);

  assert.deepEqual(current.map(({ anchor }) => anchor), ['0', '1', '2', '3', '5', '7', '8', '9', '10', '11', '12', '13']);
  assert.deepEqual(eventsOf(next), current);
  assert.match(next, /<strong>build<\/strong>/);
  assert.match(next, /<details[^>]*\sdata-tool-call[^>]*\sdata-failed/);
});

const linkTo = (body: string, attribute: string): string | undefined => body.match(new RegExp(`<a\\s[^>]*\\b${attribute}[^>]*>`))?.[0].match(/href="([^"]*)"/)?.[1];

test('given a run\'s page under /next, when the operator follows the link to the full transcript, then it opens under /next in the new frame', async () => {
  const app = appWith(mixed);
  const runPage = await (await app.request('/next/runs/run-01')).text();

  const href = linkTo(runPage, 'data-activity-open');
  const [row] = linksIn(runPage.match(/<li[^>]*\sdata-activity-row[\s\S]*?<\/li>/)?.[0] ?? '');
  const transcript = await (await app.request(href!)).text();

  assert.equal(href, NEXT);
  assert.equal(row?.[1], `${NEXT}#event-13`);
  assert.match(transcript, /<nav data-menu-bar/);
  assert.equal(linkTo(transcript, 'data-back-to-run'), '/next/runs/run-01');
  assert.equal(linkTo(transcript, 'data-ui-switch'), '/runs/run-01/transcript');
  assert.equal(linkTo(await (await app.request('/runs/run-01/transcript')).text(), 'data-ui-switch'), NEXT);
});

test('given a run stopped by a signal, when its run page is opened under /next, then the link to the call in flight opens the transcript under /next', async () => {
  const body = await pageOf(
    [call('c1', 'make'), { type: 'result', status: 'error', sessionId: null, error: 'killed', signalDeath: { signal: 'SIGKILL', toolCallId: 'c1' } }] as HarnessEvent[],
    '/next/runs/run-01',
    { status: 'error', error: 'killed' },
  );

  assert.equal(linkTo(body, 'data-signal-tool-call'), `${NEXT}#event-0`);
});

const delegating: HarnessEvent[] = [
  { type: 'tool_call', id: 'sub', name: 'subagent', arguments: { task: 'count the files', cwd: '/srv/repo' } },
  say('Listing them.', { subagent: 'sub', timestamp: '2026-09-21T10:00:06.000Z' }),
  { type: 'tool_call', id: 'c1', name: 'bash', arguments: { command: 'ls' }, subagent: 'sub' },
  { type: 'tool_result', id: 'c1', isError: true, text: 'denied', subagent: 'sub' },
  say('there are nine', { subagent: 'sub' }),
  answer('sub', 'there are nine'),
  say('orphaned work', { subagent: 'unknown' }),
] as HarnessEvent[];

const figuresOf = (body: string): string[] =>
  [...body.slice(0, body.indexOf('</main>')).matchAll(/<summary[^>]*>((?:(?!<\/summary>)[\s\S])*?data-subagent-figures[\s\S]*?)<\/summary>/g)].map((match) => textOf(match[1] ?? ''));

test('given a run that used a subagent, when its full transcript is opened in both UIs, then both gather the subagent\'s events in the same group with the same figures', async () => {
  const currentBody = await pageOf(delegating, '/runs/run-01/transcript');
  const current = eventsOf(currentBody);
  const nextBody = await pageOf(delegating, NEXT);

  assert.deepEqual(current.map(({ anchor }) => anchor), ['0', '6']);
  assert.match(current[0]!.text, /count the files Listing them\..*\/srv\/repo .*Listing them\. bash ls error Arguments .*denied report there are nine$/);
  assert.deepEqual(eventsOf(nextBody), current);
  assert.equal(figuresOf(nextBody).length, 2);
  assert.deepEqual(figuresOf(nextBody), figuresOf(currentBody));
  assert.equal([...nextBody.matchAll(/<details[^>]*\sdata-subagent-group/g)].length, 2);
});

test('given a run with no transcript, when its full transcript is opened under /next, then it says none was captured', async () => {
  assert.match(textOf(await pageOf([], NEXT)), /No transcript captured\./);
});

test('given a running workload\'s transcript open under /next, when the workload writes a new event, then the page is told to update and shows it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-transcripts-'));
  const path = join(dir, 'run-01.jsonl');
  writeFileSync(path, transcriptLine(say('first')));
  const store = Store.open(':memory:');
  store.runs.insertRun(runRecord({ id: 'run-01', transcriptRef: 'run-01.jsonl', status: 'running', endTime: null }));
  const app = appOver(store, dir, { checkIntervalMs: 5 });

  const page = await (await app.request(NEXT)).text();
  const version = page.match(/id="live"[^>]*\sdata-version="([^"]*)"/)?.[1]?.replaceAll('&quot;', '"');
  const stream = await app.request(`/events?${new URLSearchParams({ page: NEXT, version: version ?? '' })}`);
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  const pending = reader.read();
  await sleep(30);
  appendFileSync(path, transcriptLine(say('second')));
  const { value } = await pending;
  await reader.cancel();

  assert.match(page, /id="new-activity"/);
  assert.match(new TextDecoder().decode(value), /event: change/);
  assert.match(await (await app.request(NEXT)).text(), /second/);
});

const filtersOf = (body: string): { label: string; href: string; selected: boolean }[] =>
  [...body.matchAll(/<a[^>]*\sdata-filter="[^"]*"[^>]*>([\s\S]*?)<\/a>/g)].map(([link, label]) => ({
    label: textOf((label ?? '').replace(/</g, ' <')),
    href: link.match(/href="([^"]*)"/)?.[1] ?? '',
    selected: /\saria-current="page"/.test(link),
  }));

const emptyNoteOf = (body: string): string => textOf(body.match(/<p[^>]*\sdata-empty[^>]*>[\s\S]*?<\/p>/)?.[0] ?? '');

const countedLength = (body: string): string | undefined => body.match(/\sdata-transcript="([^"]*)"/)?.[1];

test('given a run with narration, thinking, tool calls and a subagent, when each filter is chosen in both UIs, then both offer the same counts and show the same events', async () => {
  const app = appWith([...mixed, ...delegating]);
  const read = async (path: string): Promise<string> => (await app.request(path)).text();

  for (const query of ['', '?show=messages', '?show=tools', '?show=errors', '?show=subagents', '?show=bogus']) {
    const current = await read(`/runs/run-01/transcript${query}`);
    const next = await read(`${NEXT}${query}`);

    assert.deepEqual(eventsOf(next), eventsOf(current), query);
    assert.deepEqual(
      filtersOf(next),
      filtersOf(current).map((filter) => ({ ...filter, href: `/next${filter.href}` })),
      query,
    );
    assert.equal(countedLength(next), countedLength(current), query);
  }
});

test('given a run with narration, thinking and tool calls, when the operator hides tool calls under /next, then the address keeps that choice and the other events show', async () => {
  const app = appWith(mixed);
  const page = await (await app.request(NEXT)).text();

  const href = filtersOf(page).find(({ label }) => label.startsWith('Messages'))?.href;
  const filtered = await (await app.request(href!)).text();

  assert.equal(href, `${NEXT}?show=messages`);
  assert.doesNotMatch(filtered, /data-tool-call/);
  assert.match(filtered, /Looking at the/);
  assert.match(filtered, /Weighing the options/);
  assert.equal(linkTo(filtered, 'data-ui-switch'), '/runs/run-01/transcript?show=messages');
  assert.equal(linkTo(await (await app.request('/runs/run-01/transcript?show=messages')).text(), 'data-ui-switch'), href);
});

test('given a filter that no event matches, when it is chosen under /next, then the page says so', async () => {
  const body = await pageOf([say('only talking')], `${NEXT}?show=tools`);

  assert.equal(emptyNoteOf(body), 'No events match this filter.');
});
