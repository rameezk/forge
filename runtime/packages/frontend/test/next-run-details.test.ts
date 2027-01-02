import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type NewGeneration, type RunRecord, type RunSkillLoad } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { openingTag, textOf } from './html.ts';

const STARTED = '2026-09-21T10:00:00.000Z';
const ENDED = '2026-09-21T12:00:00.000Z';
const NOW = '2026-09-21T14:00:00.000Z';
const TICKET = { repository: 'forge', number: 381, url: 'https://github.com/rameezk/forge/issues/381' };
const PULL_REQUEST = { repository: 'forge', number: 400, url: 'https://github.com/rameezk/forge/pull/400' };

const detailsBlock = (body: string, attribute: string): string => {
  const opening = body.search(new RegExp(`<details[^>]*\\s${attribute}(?=[\\s>=])`));
  if (opening === -1) return '';
  let depth = 0;
  for (const tag of body.slice(opening).matchAll(/<details\b|<\/details>/g)) {
    depth += tag[0] === '</details>' ? -1 : 1;
    if (depth === 0) return body.slice(opening, opening + tag.index + tag[0].length);
  }
  return '';
};

const pagesOf = async (store: Store, transcriptDir?: string): Promise<{ current: string; next: string }> => {
  const app = appOver(store, transcriptDir, { clock: () => new Date(NOW) });
  const pageAt = async (path: string): Promise<string> => {
    const response = await app.request(path);
    assert.equal(response.status, 200, path);
    return response.text();
  };
  return { current: await pageAt('/runs/run-01'), next: await pageAt('/next/runs/run-01') };
};

const storeWith = (run: Partial<RunRecord> = {}): Store => {
  const store = Store.open(':memory:');
  store.runs.insertRun(runRecord({ id: 'run-01', startTime: STARTED, endTime: ENDED, ticket: TICKET, ...run }));
  return store;
};

const generation = (store: Store, fields: Partial<NewGeneration> = {}): void =>
  store.runs.recordGeneration({ runId: 'run-01', generationId: 'g1', subagent: null, kind: 'message', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, estimatedCostUsd: null, listPriceEquivalentUsd: null, createdAt: STARTED, ...fields } as NewGeneration);

const billedBy = (store: Store, providers: string[]): void => {
  providers.forEach((_, index) => generation(store, { generationId: `g${index}` }));
  const ids = store.runs.unsettledGenerations().map(({ id }) => id);
  store.runs.recordLookups(ids.map((id, index) => ({ id, billing: { costUsd: 1, usage: null, reasoningTokens: null, provider: providers[index]!, model: null } })), ENDED);
};

const skillLoad = (store: Store, fields: Partial<RunSkillLoad>): void =>
  store.runs.recordSkillLoad({ runId: 'run-01', skill: 'tdd', source: 'read', subagent: null, coverage: null, loadedAt: STARTED, ...fields } as RunSkillLoad);

const fingerprint = (store: Store, forgeGitSha: string | null): void =>
  store.runs.recordFingerprint('run-01', {
    fingerprint: { model: 'anthropic/claude-opus-4', reasoningEffort: 'high', harnessArgs: [], harnessVersion: null, promptTemplate: 'abcd1234', systemPrompt: null, tools: null, skills: null },
    hash: 'a'.repeat(64),
    forgeGitSha,
    baseCommit: null,
  });

const rowsOf = (body: string): [string, string, [string, string][]][] =>
  [...detailsBlock(body, 'data-run-details').matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)].map(([, term, value]) => [
    textOf(term!),
    textOf(value!),
    [...value!.matchAll(/<a\s[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, label]): [string, string] => [textOf(label!), href!]),
  ]);

const COUNTERS = { toolCalls: 12, failedToolResults: 2, retries: 1, compactions: 0 };

const STATES: Record<string, { seed: () => Store; transcripts?: Record<string, string>; terms: string[] }> = {
  'a finished run with everything recorded': {
    seed: () => {
      const store = storeWith({ costStatus: 'subscription', costUsd: 0, cacheReadTokens: 800, cacheWriteTokens: 200, counters: COUNTERS, transcriptRef: 'run-01.jsonl' });
      generation(store, { listPriceEquivalentUsd: 0.25 });
      generation(store, { generationId: 'g2' });
      fingerprint(store, '0123456789abcdef');
      skillLoad(store, { skill: 'work-on', source: 'prompt' });
      skillLoad(store, { skill: 'tdd', coverage: { coveredLines: 10, totalLines: 40 } });
      skillLoad(store, { skill: 'code-review', subagent: 'call_a' });
      return store;
    },
    transcripts: { 'run-01.jsonl': '', 'run-01.events.jsonl': '{}\n', 'run-01.requests.jsonl': '{}\n' },
    terms: ['Harness', 'Config', 'Forge', 'Providers', 'Cache', 'List-price equivalent', 'Tool calls', 'Failed tool results', 'Retries', 'Compactions', 'Skills', 'Downloads'],
  },
  'a revision billed by two providers': {
    seed: () => {
      const store = storeWith();
      billedBy(store, ['Anthropic', 'Google']);
      fingerprint(store, null);
      store.workloads.startRevision(PULL_REQUEST, [], 'run-01', STARTED, 1);
      return store;
    },
    terms: ['Harness', 'Config', 'Forge', 'Providers', 'Cache', 'Revises'],
  },
  'a conflict resolution whose cost is still pending': {
    seed: () => {
      const store = storeWith({ costStatus: 'pending' });
      store.workloads.startConflictResolution(PULL_REQUEST, [], 'run-01', STARTED, 1, { headSha: 'head', defaultSha: 'default' });
      return store;
    },
    terms: ['Harness', 'Config', 'Providers', 'Cache', 'Conflict resolution of'],
  },
  'a run with no provider to show': {
    seed: () => storeWith(),
    terms: ['Harness', 'Config', 'Providers', 'Cache'],
  },
};

for (const [state, { seed, transcripts = {}, terms }] of Object.entries(STATES)) {
  test(`given ${state}, when its run page is opened in both UIs, then both show the same run details with the same values and links`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-next-details-'));
    for (const [name, content] of Object.entries(transcripts)) writeFileSync(join(dir, name), content);

    const { current, next } = await pagesOf(seed(), dir);

    assert.deepEqual(rowsOf(next).map(([term]) => term), terms);
    assert.deepEqual(rowsOf(next), rowsOf(current));
    if (terms.includes('Revises')) assert.equal(rowsOf(next).find(([term]) => term === 'Providers')?.[1], 'Anthropic, Google');
    const details = detailsBlock(next, 'data-run-details');
    assert.match(openingTag(details), /\sopen[\s>]/);
    assert.match(openingTag(details), /\sdata-collapsed-on-phone[\s>]/);
    assert.equal(textOf(details.match(/<summary[\s\S]*?<\/summary>/)![0]), 'Run details');
  });
}

const jsonLines = (lines: unknown[]): string => lines.map((line) => `${JSON.stringify(line)}\n`).join('');

const SYSTEM_PROMPT = 'You are a builder.\n\n<rules>\n- Keep two  spaces and <b>tags</b>\n</rules>';

const REQUEST_RECORD = jsonLines([
  { type: 'system_prompt', hash: 'h-system', value: [{ type: 'text', text: SYSTEM_PROMPT }] },
  {
    type: 'tools',
    hash: 'h-tools',
    tools: [
      { name: 'bash', description: 'Run a command.\nReturns <output>.', input_schema: { type: 'object', properties: { command: { type: 'string' } } } },
      { name: 'noop', description: '' },
    ],
  },
  { type: 'request', body: { system: { hash: 'h-system' }, messages: [], tools: { hash: 'h-tools' } }, cacheMarkers: [] },
]);

const openedText = (block: string): string[] =>
  [...block.matchAll(/<(summary|pre|code)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(([, tag, content]) => (tag === 'summary' ? textOf(content!) : content!));

const foldsIn = (body: string): string[] => [...body.matchAll(/<details\b[^>]*>/g)].map(([tag]) => tag);

const recordDir = (record: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-next-context-'));
  writeFileSync(join(dir, 'run-01.requests.jsonl'), record);
  return dir;
};

test('given a run with a recorded system prompt and tools, when its run page is opened under /next, then both are folded and each opens to the same text today\'s run page shows', async () => {
  const { current, next } = await pagesOf(storeWith(), recordDir(REQUEST_RECORD));

  for (const attribute of ['data-system-prompt', 'data-tools']) {
    const block = detailsBlock(next, attribute);
    assert.deepEqual(foldsIn(block).filter((tag) => /\sopen[\s=>]/.test(tag)), [], attribute);
    assert.deepEqual(openedText(block), openedText(detailsBlock(current, attribute)), attribute);
  }
  assert.ok(openedText(detailsBlock(next, 'data-system-prompt')).join().includes('&lt;b&gt;tags&lt;/b&gt;'));
  assert.equal(textOf(detailsBlock(next, 'data-tools').match(/<summary[\s\S]*?<\/summary>/)![0]), 'Tools 2');
});

test('given a run with no request record, when its run page is opened under /next, then there is no system prompt or tools fold', async () => {
  const { next } = await pagesOf(storeWith());

  assert.doesNotMatch(next, /data-system-prompt|data-tools/);
});
