import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, transcriptLine, type HarnessEvent, type RunRecord } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { textOf } from './html.ts';

const STARTED = '2026-09-21T10:00:00.000Z';

const at = (seconds: number): string => new Date(Date.parse(STARTED) + seconds * 1000).toISOString();

const usage = { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

const said = (generationId: string, text: string, seconds: number, subagent?: string): HarnessEvent => ({
  type: 'message', role: 'assistant', text, usage, generationId, at: at(seconds), ...(subagent === undefined ? {} : { subagent }),
});

const events: HarnessEvent[] = [
  { type: 'message', role: 'user', text: 'fix the bug', usage, generationId: null, at: at(0) },
  said('gen-1', 'looking at it', 10),
  { type: 'tool_call', id: 't1', name: 'bash', arguments: { command: 'ls -la' }, at: at(10) },
  { type: 'tool_result', id: 't1', isError: true, text: 'no such file', at: at(12) },
  { type: 'retry', attempt: 1, maxAttempts: 3, delayMs: 10, error: 'overloaded', at: at(13) },
  said('gen-2', 'delegating', 20),
  { type: 'tool_call', id: 'task-1', name: 'subagent', arguments: { task: 'review the diff' }, at: at(20) },
  said('gen-3', 'reviewed', 30, 'task-1'),
  { type: 'tool_result', id: 'task-1', isError: false, text: 'looks fine', at: at(31) },
  said('gen-4', 'all done', 60),
];

const seeded = (run: Partial<RunRecord> = {}, transcript: HarnessEvent[] = events) => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-transcripts-'));
  const store = Store.open(':memory:');
  store.runs.insertRun(runRecord({ id: 'run-01', startTime: STARTED, endTime: at(80), transcriptRef: 'run-01.jsonl', ...run }));
  writeFileSync(join(dir, 'run-01.jsonl'), transcript.map(transcriptLine).join(''));
  const prompts = [5000, 5000, 400, 6000];
  prompts.forEach((cacheReadTokens, index) => {
    store.runs.recordGeneration({
      runId: 'run-01',
      generationId: `gen-${index + 1}`,
      subagent: index === 2 ? 'task-1' : null,
      kind: 'message',
      usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: index === 1 ? 100 : cacheReadTokens, cacheWriteTokens: 0 },
      estimatedCostUsd: 0.01 * (index + 1),
      listPriceEquivalentUsd: null,
      createdAt: at(index + 1),
    });
  });
  const app = appOver(store, dir, { clock: () => new Date(at(90)) });
  return async (path: string): Promise<string> => (await app.request(path)).text();
};

const attributeOf = (markup: string, pattern: RegExp): string => markup.match(pattern)?.[1] ?? '';

const named = (markup: string, attribute: string): string =>
  textOf(markup.match(new RegExp(`<span[^>]*\\s${attribute}(?=[\\s>])[^>]*>([\\s\\S]*?)</span>`))?.[1] ?? '');

const stepsOf = (body: string) =>
  (body.match(/<(div|summary)[^>]*\sdata-step(?=[\s=>])[\s\S]*?<\/\1>/g) ?? []).map((step) => ({
    key: attributeOf(step, /data-step-key="([^"]*)"/),
    level: attributeOf(step, /aria-level="([^"]*)"/),
    kind: attributeOf(step, /data-step-kind="([^"]*)"/),
    cacheMiss: / data-cache-miss/.test(step),
    retried: / data-retried/.test(step),
    open: / data-step-open/.test(step),
    badges: [...step.matchAll(/data-badge="([^"]*)"[^>]*>(?:<i[^>]*><\/i>)?([^<]*)</g)].map(([, name, label]) => `${name}:${label}`),
    name: named(step, 'data-step-name'),
    duration: named(step, 'data-step-duration'),
    cost: textOf(step.slice(step.indexOf('data-step-cost')).replace(/^[^>]*>/, '')),
    costBar: attributeOf(step, /data-step-bar style="([^"]*)"/),
    timeBar: attributeOf(step, /data-step-time-bar style="([^"]*)"/),
  }));

const detailsOf = (body: string): string[] =>
  (body.match(/<section[^>]*\sdata-step-detail="[\s\S]*?<\/section>/g) ?? []).map(
    (detail) => `${textOf(detail)} ${attributeOf(detail, /href="([^"]*)"[^>]*data-detail-transcript/)}`,
  );

const summaryOf = (body: string): string => textOf(body.match(/<summary[^>]*\sdata-trace-summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? 'missing');

const viewsOf = (body: string): string[] =>
  [...body.matchAll(/<button[^>]*\sdata-trace-view="([^"]*)"([^>]*)>/g)].map(([, view, rest]) => `${view}${rest}`.replace(/\sclass="[^"]*"/, ''));

test('given a run with model calls, tool calls, a retried call and a subagent, when its run page is opened in both UIs, then both show the same folded trace with the same steps, details and views, and each links to the transcript in its own UI', async () => {
  const get = seeded();

  const [current, next] = [await get('/runs/run-01'), await get('/next/runs/run-01')];

  const steps = stepsOf(next);
  assert.deepEqual(steps.map(({ key, kind }) => `${key} ${kind}`), ['0 generation', '0-0 tool', '1 generation', '1-0 subagent', '1-0-0 generation', '2 generation']);
  assert.deepEqual(steps, stepsOf(current));
  assert.equal(detailsOf(next).length, steps.length);
  assert.deepEqual(detailsOf(next), detailsOf(current).map((detail) => detail.replace(/ (\/runs\/\S+)$/, ' /next$1')));
  const transcript = await get('/next/runs/run-01/transcript');
  const targets = detailsOf(next).map((detail) => attributeOf(detail, /#(event-\d+)$/));
  assert.deepEqual(targets.filter((target) => !transcript.includes(`id="${target}"`)), []);
  assert.equal(summaryOf(next), summaryOf(current));
  assert.deepEqual(viewsOf(next), viewsOf(current));
  assert.match(next, /<details(?![^>]*\sopen)[^>]*\sdata-trace-section/);
  assert.match(next, /<div[^>]*\sdata-trace[\s>][^>]*data-bars="time"|<div[^>]*data-bars="time"[^>]*\sdata-trace[\s>]/);
});
