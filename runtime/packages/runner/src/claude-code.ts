import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  rmSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import {
  SkillLoadTracker,
  type SkillCatalog,
  type CompactionEvent,
  type HarnessEvent,
  type HarnessOutput,
  type MessageEvent,
  type RetryEvent,
  type TokenUsage,
  type ToolCallEvent,
  type ToolResultEvent,
} from '@forge/shared';
import { recordOf } from '@forge/pi-request-record';
import { claudeCodeCatalog, requireClaudeCodeSkill } from './claude-code-checkout.ts';
import { claudeCodeInstructionsHash, claudeCodeNormalizer, claudeCodeSettingsHash, claudeCodeSkillsHash, claudeCodeAgentsHash, claudeCodeCommandsHash } from './claude-code-fingerprint.ts';
import { writeClaudeCodeConfig } from './claude-code-config.ts';
import { underDevShell } from './devshell.ts';
import { NARRATION_INSTRUCTION } from './prompts.ts';
import {
  type Harness,
  type FingerprintBasis,
  type HarnessIdentity,
  type HarnessInvocation,
  type HarnessRun,
  type HarnessRunSetup,
  type HarnessSinks,
} from './harness.ts';
import {
  NON_JSON_EXCERPT_CHARS,
  nonEmpty,
  realCommand,
  runHarnessProcess,
  versionOutput,
  type HarnessStream,
} from './harness-process.ts';
import type { ClaudeToolsConfig } from './environment.ts';
import { InFlightCalls, signalDeathField, signalDeathReport } from './in-flight.ts';
import type { Sandbox } from './sandbox.ts';
import { tokenCount } from './token-count.ts';

const FORBIDDEN_TOOLS = ['AskUserQuestion', 'Monitor'];

const WITHHELD_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

const withoutCredentials = (env: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !WITHHELD_ENV.includes(name)));

export function claudeCodeEnv(
  env: Record<string, string>,
  configDir: string,
  bodiesDir: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    ...withoutCredentials(env),
    CLAUDE_CONFIG_DIR: configDir,
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_LOGS_EXPORTER: 'none',
    OTEL_METRICS_EXPORTER: 'none',
    OTEL_TRACES_EXPORTER: 'none',
    OTEL_LOG_RAW_API_BODIES: `file:${bodiesDir}`,
    ...extra,
  };
}

const BODIES_TIMEOUT_MS = 10_000;

const PRIVATE_DIR = 0o700;

const MAX_INDEX_BYTES = 16 * 1024 * 1024;

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

const MAX_REQUEST_BYTES = 32 * 1024 * 1024;

const BODIES_POLL_MS = 20;
const REQUEST_BODY_GRACE_MS = 2_000;

const SYNTHETIC_MODEL = '<synthetic>';

const COMPACTION_SOURCE = 'compact';

const COMPACTION_HANDOFF = 'This session is being continued from a previous conversation';

export interface ClaudeCodeArgsOptions {
  maxCostUsd: number | null;
  extraArgs: string[];
  settings: string;
  plugin: string;
}

const forgeInstructions = (invocation: HarnessInvocation): string =>
  [invocation.instruction, NARRATION_INSTRUCTION].join('\n\n');

export const claudeCodeArgs = (
  invocation: HarnessInvocation,
  { maxCostUsd, extraArgs, settings, plugin }: ClaudeCodeArgsOptions,
): string[] => [
  '-p',
  '--output-format',
  'stream-json',
  '--verbose',
  '--no-session-persistence',
  '--dangerously-skip-permissions',
  '--setting-sources',
  'user',
  '--settings',
  settings,
  '--plugin-dir',
  plugin,
  '--append-system-prompt',
  forgeInstructions(invocation),
  '--append-subagent-system-prompt',
  forgeInstructions(invocation),
  '--forward-subagent-text',
  '--disallowedTools',
  ...FORBIDDEN_TOOLS,
  '--model',
  invocation.model,
  ...(invocation.reasoningEffort === undefined
    ? []
    : ['--effort', invocation.reasoningEffort]),
  ...(maxCostUsd === null ? [] : ['--max-budget-usd', String(maxCostUsd)]),
  ...extraArgs,
];

interface ClaudeContent {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

interface ClaudeLine {
  type?: string;
  subtype?: string;
  session_id?: string;
  parent_tool_use_id?: string | null;
  timestamp?: string;
  request_id?: string;
  is_error?: boolean;
  result?: unknown;
  attempt?: unknown;
  max_retries?: unknown;
  retry_delay_ms?: unknown;
  error_status?: unknown;
  error?: unknown;
  compact_metadata?: { trigger?: unknown; pre_tokens?: unknown; post_tokens?: unknown };
  message?: { id?: string; model?: string; content?: unknown };
}

interface ClaudeBody {
  model?: unknown;
  stop_reason?: unknown;
  content?: unknown;
  usage?: Record<string, unknown>;
}

interface IndexEntry {
  message_id?: unknown;
  request_id?: unknown;
  request_file?: unknown;
  response_file?: unknown;
  query_source?: unknown;
  model?: unknown;
}

interface Recorded {
  messageId: string | null;
  contentBlocks: number;
  requestId: string | null;
  stopReason: string | null;
  model: string | null;
  usage: TokenUsage;
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const blocksOf = (content: unknown): ClaudeContent[] =>
  Array.isArray(content) ? (content as ClaudeContent[]) : [];

const readRegularFile = (path: string, limit: number, from = 0): string | null => {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    const { size } = stat;
    if (!stat.isFile() || size > limit) return null;
    const wanted = Math.max(size - from, 0);
    const buffer = Buffer.alloc(wanted);
    let filled = 0;
    while (filled < wanted) {
      const read = readSync(fd, buffer, filled, wanted - filled, from + filled);
      if (read === 0) break;
      filled += read;
    }
    return buffer.toString('utf8', 0, filled);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

class RecordedBodies {
  readonly #dir: string;
  readonly #entries = new Map<string, IndexEntry>();
  readonly #compactions: IndexEntry[] = [];
  readonly #awaitedSince = new Map<unknown, number>();
  #offset = 0;
  #closed = false;

  constructor(dir: string) {
    this.#dir = dir;
  }

  close(): void {
    this.#closed = true;
  }

  awaitsRequest(messageId: string): boolean {
    this.#refresh();
    return this.#awaits(this.#entries.get(messageId));
  }

  #awaits(entry: IndexEntry | undefined): boolean {
    if (this.#closed || entry === undefined || !nonEmpty(entry.request_file)) return false;
    const since = this.#awaitedSince.get(entry.message_id) ?? Date.now();
    this.#awaitedSince.set(entry.message_id, since);
    if (Date.now() - since >= REQUEST_BODY_GRACE_MS) return false;
    return this.#requestOf(entry) === null;
  }

  hasUnclaimedCompactions(): boolean {
    this.#refresh();
    return this.#compactions.length > 0;
  }

  peekCompaction(): Recorded | 'awaiting-request' | null {
    this.#refresh();
    const entry = this.#compactions[0];
    if (entry === undefined) return null;
    const recorded = this.#recorded(entry);
    if (recorded === null) return null;
    if (this.#awaits(entry)) return 'awaiting-request';
    this.#compactions.shift();
    return recorded;
  }

  #refresh(): void {
    const added = readRegularFile(
      join(this.#dir, 'index.jsonl'),
      MAX_INDEX_BYTES,
      this.#offset,
    );
    if (added === null) return;
    const complete = added.slice(0, added.lastIndexOf('\n') + 1);
    this.#offset += Buffer.byteLength(complete);
    for (const line of complete.split('\n')) {
      const parsed = parseJson(line) as IndexEntry | null;
      if (typeof parsed?.message_id !== 'string') continue;
      this.#entries.set(parsed.message_id, parsed);
      if (parsed.query_source === COMPACTION_SOURCE) this.#compactions.push(parsed);
    }
  }

  request(messageId: string): unknown {
    this.#refresh();
    const entry = this.#entries.get(messageId);
    return entry === undefined ? null : this.#requestOf(entry);
  }

  #requestOf(entry: IndexEntry): unknown {
    const file = nonEmpty(entry.request_file);
    if (file === null || basename(file) !== file) return null;
    const text = readRegularFile(join(this.#dir, file), MAX_REQUEST_BYTES);
    return text === null ? null : parseJson(text);
  }

  peek(messageId: string): Recorded | null {
    this.#refresh();
    const entry = this.#entries.get(messageId);
    return entry === undefined ? null : this.#recorded(entry);
  }

  #recorded(entry: IndexEntry): Recorded | null {
    const file = nonEmpty(entry.response_file);
    if (file === null || basename(file) !== file) return null;
    const text = readRegularFile(join(this.#dir, file), MAX_RESPONSE_BYTES);
    if (text === null) return null;
    const body = parseJson(text) as ClaudeBody | null;
    const usage = body?.usage;
    if (typeof usage !== 'object' || usage === null) return null;
    const inputTokens = tokenCount(usage.input_tokens);
    const outputTokens = tokenCount(usage.output_tokens);
    if (inputTokens === null || outputTokens === null) return null;
    return {
      messageId: nonEmpty(entry.message_id),
      contentBlocks: blocksOf(body?.content).length,
      requestId: nonEmpty(entry.request_id),
      stopReason: nonEmpty(body?.stop_reason),
      model: nonEmpty(body?.model) ?? nonEmpty(entry.model),
      usage: {
        inputTokens,
        outputTokens,
        cacheReadTokens: tokenCount(usage.cache_read_input_tokens) ?? 0,
        cacheWriteTokens: tokenCount(usage.cache_creation_input_tokens) ?? 0,
      },
    };
  }
}

interface Turn {
  scope: string | null;
  messageId: string;
  requestId: string | null;
  model: string | null;
  timestamp: string | null;
  blocks: number;
  text: string[];
  thinking: string[];
  calls: ToolCallEvent[];
  end: { signal: string; at: number } | null;
}

type CompactionKnown = Partial<
  Pick<CompactionEvent, 'reason' | 'tokensBefore' | 'tokensAfter'>
>;

type Entry =
  | { kind: 'turn'; turn: Turn }
  | { kind: 'event'; scope: string | null; event: ToolResultEvent | RetryEvent }
  | { kind: 'compaction'; scope: string | null; known: CompactionKnown };

const toolResultText = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : blocksOf(content)
        .flatMap((part) =>
          part.type === 'text' && part.text !== undefined ? [part.text] : [],
        )
        .join('');

const timestampOf = (time: string | undefined): { timestamp?: string } => {
  const date = new Date(time ?? Number.NaN);
  return Number.isNaN(date.getTime()) ? {} : { timestamp: date.toISOString() };
};

const toolCall = (block: ClaudeContent): ToolCallEvent => ({
  type: 'tool_call',
  id: block.id ?? '',
  name: block.name ?? '',
  arguments: block.input,
});

const isCompactionHandoff = (line: ClaudeLine): boolean =>
  blocksOf(line.message?.content).some(
    (block) => block.type === 'text' && block.text?.startsWith(COMPACTION_HANDOFF) === true,
  );

const retryError = ({ error, error_status: status }: ClaudeLine): string | null => {
  const reason = nonEmpty(error);
  const code = tokenCount(status);
  if (code === null) return reason;
  return reason === null ? `HTTP ${code}` : `${reason} (HTTP ${code})`;
};

const scoped = <
  T extends MessageEvent | ToolCallEvent | ToolResultEvent | RetryEvent | CompactionEvent,
>(
  event: T,
  scope: string | null,
): T => (scope === null ? event : { ...event, subagent: scope });

const UNRECOGNIZED_MODEL_REPORT = /^\[claude-code:unrecognized_model\] (\{.*\})$/;
const MODEL_ID = /^[\w.:/[\]-]{1,100}$/;

const unrecognizedModelOf = (line: string): string | null => {
  const report = UNRECOGNIZED_MODEL_REPORT.exec(line.trim());
  const parsed = report?.[1] === undefined ? null : parseJson(report[1]);
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { model } = parsed as { model?: unknown };
  return typeof model === 'string' && MODEL_ID.test(model) ? model : null;
};

class ClaudeCodeStream implements HarnessStream {
  readonly #rawEvent: HarnessSinks['rawEvent'];
  readonly #requestRecord: HarnessSinks['requestRecord'];
  readonly #defined = new Set<string>();
  readonly #bodies: RecordedBodies;
  readonly #stop: AbortSignal;
  readonly #turns = new Map<string | null, Turn>();
  readonly #queue: Entry[] = [];
  readonly #flushed = new Set<string>();
  readonly #holders = new Map<string, string | null>();
  readonly #announced = new Set<string | null>();
  readonly #spoken = new Set<string | null>();
  #compactionSince: number | null = null;
  #sessionId: string | null = null;
  #outcome: { error: string | null } | null = null;
  #malformed: string | null = null;

  constructor(sinks: HarnessSinks, bodies: RecordedBodies) {
    this.#rawEvent = sinks.rawEvent;
    this.#requestRecord = sinks.requestRecord;
    this.#stop = sinks.stop;
    this.#bodies = bodies;
  }

  get malformed(): string | null {
    return this.#malformed;
  }

  fail(reason: string): void {
    this.#malformed ??= reason;
  }

  async *events(lines: AsyncIterable<string>): AsyncGenerator<HarnessEvent> {
    const iterator = lines[Symbol.asyncIterator]();
    const arm = (): Promise<IteratorResult<string>> => {
      const pending = iterator.next();
      pending.catch(() => undefined);
      return pending;
    };
    let next = arm();
    for (;;) {
      const read = this.#pending
        ? await Promise.race([next, sleep(BODIES_POLL_MS).then(() => null)])
        : await next;
      if (read === null) {
        yield* this.#advance();
        if (this.malformed !== null) return;
        continue;
      }
      if (read.done === true) break;
      next = arm();
      yield* this.#translate(read.value);
      if (this.malformed !== null) return;
    }
    yield* this.#finish();
  }

  async *#translate(line: string): AsyncGenerator<HarnessEvent> {
    if (line.trim() === '') return;
    const parsed = parseJson(line) as ClaudeLine | null;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      this.fail(`claude emitted non-JSON output: ${line.slice(0, NON_JSON_EXCERPT_CHARS)}`);
      return;
    }
    this.#rawEvent(parsed);
    this.#sessionId = nonEmpty(parsed.session_id) ?? this.#sessionId;
    switch (parsed.type) {
      case 'assistant':
        yield* this.#assistant(parsed);
        break;
      case 'user':
        yield* this.#user(parsed);
        break;
      case 'system':
        this.#system(parsed);
        break;
      case 'result':
        this.#endAll('a result line');
        this.#outcome = {
          error:
            parsed.is_error === true
              ? (nonEmpty(parsed.result) ?? 'claude reported an error without saying which')
              : null,
        };
        break;
    }
    yield* this.#advance();
  }

  async *#finish(): AsyncGenerator<HarnessEvent> {
    this.#bodies.close();
    this.#endAll('the end of the stream');
    yield* this.#drainAll();
    while (this.malformed === null && this.#bodies.hasUnclaimedCompactions()) {
      this.#queue.push({ kind: 'compaction', scope: null, known: {} });
      yield* this.#drainAll();
    }
  }

  get #pending(): boolean {
    return this.#queue.length > 0;
  }

  async *#advance(): AsyncGenerator<HarnessEvent> {
    yield* this.#release();
    this.#audit();
  }

  stderrLine(line: string): HarnessOutput | null {
    const model = unrecognizedModelOf(line);
    return model === null ? null : { type: 'unrecognized_model', model };
  }

  result(exitFailure: Error | null, calls: InFlightCalls): HarnessEvent {
    const death = signalDeathReport(exitFailure, calls);
    const error =
      this.#malformed ??
      this.#outcome?.error ??
      death?.error ??
      exitFailure?.message ??
      (this.#outcome === null ? 'claude stream ended without a final result' : null);
    return {
      type: 'result',
      status: error === null ? 'success' : 'error',
      sessionId: this.#sessionId,
      error,
      ...signalDeathField(death, error),
    };
  }

  async *#drainAll(): AsyncGenerator<HarnessEvent> {
    while (this.#queue.length > 0 && this.malformed === null) {
      yield* this.#advance();
      if (this.#queue.length === 0 || this.malformed !== null) return;
      await sleep(BODIES_POLL_MS);
    }
  }

  #expired(since: number): boolean {
    return this.#stop.aborted || Date.now() - since >= BODIES_TIMEOUT_MS;
  }

  #audit(): void {
    if (this.malformed !== null) return;
    for (const entry of this.#queue) {
      if (entry.kind !== 'turn') continue;
      const { turn } = entry;
      if (turn.end === null || turn.model === SYNTHETIC_MODEL) continue;
      if (!this.#expired(turn.end.at)) continue;
      if (this.#bodies.peek(turn.messageId) !== null) continue;
      const waited = ((Date.now() - turn.end.at) / 1000).toFixed(1);
      this.fail(
        `claude recorded no usage for its response ${turn.messageId}, so the run's generations would be incomplete: waited ${waited}s after ${turn.end.signal}`,
      );
      return;
    }
  }

  async *#release(): AsyncGenerator<HarnessEvent> {
    while (this.malformed === null) {
      const entry = this.#queue[0];
      if (entry === undefined) return;
      if (entry.kind === 'event') {
        this.#queue.shift();
        yield scoped(entry.event, entry.scope);
      } else if (entry.kind === 'turn') {
        const recorded = this.#readyBody(entry.turn);
        if (recorded === undefined) return;
        this.#queue.shift();
        if (this.#turns.get(entry.turn.scope) === entry.turn) {
          this.#turns.delete(entry.turn.scope);
        }
        yield* this.#report(entry.turn, recorded);
      } else {
        if (!(yield* this.#releaseCompaction(entry))) return;
        this.#queue.shift();
      }
    }
  }

  #readyBody(turn: Turn): Recorded | null | undefined {
    if (turn.model === SYNTHETIC_MODEL) return turn.end === null ? undefined : null;
    const recorded = this.#bodies.peek(turn.messageId);
    if (recorded === null) return undefined;
    const complete =
      turn.end !== null ||
      (recorded.contentBlocks > 0 && recorded.contentBlocks <= turn.blocks);
    return complete && !this.#bodies.awaitsRequest(turn.messageId) ? recorded : undefined;
  }

  async *#releaseCompaction(
    entry: Extract<Entry, { kind: 'compaction' }>,
  ): AsyncGenerator<HarnessEvent, boolean> {
    const recorded = this.#bodies.peekCompaction();
    if (recorded === 'awaiting-request') return false;
    if (recorded === null) {
      this.#compactionSince ??= Date.now();
      if (this.#expired(this.#compactionSince)) {
        this.fail(
          "claude recorded no usage for its compaction request, so the run's generations would be incomplete",
        );
      }
      return false;
    }
    this.#compactionSince = null;
    if (recorded.messageId !== null) {
      this.#record({ messageId: recorded.messageId, scope: entry.scope });
    }
    const { usage } = recorded;
    const { known } = entry;
    const compaction: CompactionEvent = {
      type: 'compaction',
      reason: known.reason ?? null,
      tokensBefore:
        known.tokensBefore ?? usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
      tokensAfter: known.tokensAfter ?? null,
      summary: null,
      error: null,
      calls: [
        {
          generationId: recorded.requestId,
          usage,
          ...(recorded.model === null ? {} : { model: recorded.model }),
        },
      ],
    };
    yield scoped(compaction, entry.scope);
    return true;
  }

  #end(scope: string | null, signal: string): void {
    const turn = this.#turns.get(scope);
    if (turn === undefined) return;
    this.#turns.delete(scope);
    turn.end = { signal, at: Date.now() };
  }

  #endAll(signal: string): void {
    for (const scope of [...this.#turns.keys()]) this.#end(scope, signal);
  }

  async *#assistant(line: ClaudeLine): AsyncGenerator<HarnessEvent> {
    const { message } = line;
    const messageId = nonEmpty(message?.id);
    if (messageId === null) {
      this.fail('claude emitted an assistant message without an id');
      return;
    }
    const scope = nonEmpty(line.parent_tool_use_id);
    if (!this.#known(scope)) return;
    this.#spoken.add(scope);
    if (this.#flushed.has(messageId)) {
      for (const block of blocksOf(message?.content)) {
        if (block.type === 'tool_use') {
          this.#holders.set(block.id ?? '', scope);
          yield scoped(toolCall(block), scope);
        }
      }
      return;
    }
    if (this.#turns.get(scope)?.messageId !== messageId) {
      this.#end(scope, 'a new assistant message');
    }
    let turn = this.#turns.get(scope);
    if (turn === undefined) {
      turn = {
        scope,
        messageId,
        requestId: null,
        model: nonEmpty(message?.model),
        timestamp: null,
        blocks: 0,
        text: [],
        thinking: [],
        calls: [],
        end: null,
      };
      this.#turns.set(scope, turn);
      this.#queue.push({ kind: 'turn', turn });
    }
    turn.requestId ??= nonEmpty(line.request_id);
    turn.timestamp ??= nonEmpty(line.timestamp);
    turn.blocks += blocksOf(message?.content).length;
    for (const block of blocksOf(message?.content)) {
      if (block.type === 'text' && block.text !== undefined) {
        turn.text.push(block.text);
      } else if (
        block.type === 'thinking' &&
        block.thinking !== undefined &&
        block.thinking !== ''
      ) {
        turn.thinking.push(block.thinking);
      } else if (block.type === 'tool_use') {
        turn.calls.push(toolCall(block));
        this.#holders.set(block.id ?? '', scope);
      }
    }
  }

  #system(line: ClaudeLine): void {
    if (line.subtype !== 'api_retry' && line.subtype !== 'compact_boundary') return;
    const scope = nonEmpty(line.parent_tool_use_id);
    if (!this.#known(scope)) return;
    this.#end(scope, 'a system line');
    if (line.subtype === 'compact_boundary') {
      this.#announced.add(scope);
      const meta = line.compact_metadata;
      this.#queue.push({
        kind: 'compaction',
        scope,
        known: {
          reason: nonEmpty(meta?.trigger),
          tokensBefore: tokenCount(meta?.pre_tokens),
          tokensAfter: tokenCount(meta?.post_tokens),
        },
      });
      return;
    }
    const retry: RetryEvent = {
      type: 'retry',
      attempt: tokenCount(line.attempt),
      maxAttempts: tokenCount(line.max_retries),
      delayMs: tokenCount(line.retry_delay_ms),
      error: retryError(line),
    };
    this.#queue.push({ kind: 'event', scope, event: retry });
  }

  #handoff(line: ClaudeLine): void {
    const scope = nonEmpty(line.parent_tool_use_id);
    if (!this.#known(scope) || !this.#spoken.has(scope)) return;
    if (this.#announced.delete(scope)) return;
    this.#end(scope, 'a compaction hand-off');
    this.#queue.push({ kind: 'compaction', scope, known: {} });
  }

  async *#user(line: ClaudeLine): AsyncGenerator<HarnessEvent> {
    const results = blocksOf(line.message?.content).filter(
      (block) => block.type === 'tool_result',
    );
    if (results.length === 0) {
      if (isCompactionHandoff(line)) this.#handoff(line);
      return;
    }
    const scope = nonEmpty(line.parent_tool_use_id);
    if (!this.#known(scope)) return;
    for (const block of results) {
      const event: ToolResultEvent = {
        type: 'tool_result',
        id: block.tool_use_id ?? '',
        isError: block.is_error === true,
        text: toolResultText(block.content),
      };
      this.#queue.push({ kind: 'event', scope, event });
    }
  }

  #known(scope: string | null): boolean {
    if (scope === null || this.#holders.has(scope)) return true;
    this.fail(`claude attributed a message to tool call ${scope}, which it never made`);
    return false;
  }

  #record({ messageId, scope }: Pick<Turn, 'messageId' | 'scope'>): void {
    const body = this.#bodies.request(messageId);
    if (body === null) return;
    for (const line of recordOf(body)) {
      if (line.type === 'request') {
        this.#requestRecord(scope === null ? line : { ...line, subagent: scope });
      } else if (!this.#defined.has(line.hash)) {
        this.#defined.add(line.hash);
        this.#requestRecord(line);
      }
    }
  }

  async *#report(turn: Turn, recorded: Recorded | null): AsyncGenerator<HarnessEvent> {
    this.#flushed.add(turn.messageId);
    const { scope } = turn;
    const text = turn.text.join('');
    const thinking = turn.thinking.join('\n\n');
    const when = timestampOf(turn.timestamp ?? undefined);
    if (recorded === null) {
      const failed: MessageEvent = {
        type: 'message',
        role: 'assistant',
        text,
        ...when,
        stopReason: 'error',
        error: text,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        generationId: null,
      };
      yield scoped(failed, scope);
      return;
    }
    this.#record(turn);
    const message: MessageEvent = {
      type: 'message',
      role: 'assistant',
      text,
      ...(thinking === '' ? {} : { thinking }),
      ...when,
      ...(recorded.stopReason === null ? {} : { stopReason: recorded.stopReason }),
      usage: recorded.usage,
      generationId: recorded.requestId ?? turn.requestId ?? turn.messageId,
      ...(turn.model === null ? {} : { model: turn.model }),
    };
    yield scoped(message, scope);
    for (const call of turn.calls) yield scoped(call, scope);
  }
}

const KILLED_COMMAND_EXIT = /^Exit code (\d+)\b/;

const killedWithItsCommand = ({ isError, text }: ToolResultEvent): boolean => {
  const code = isError ? Number(KILLED_COMMAND_EXIT.exec(text)?.[1]) : Number.NaN;
  return code > 128;
};

export interface ClaudeCodeHarnessOptions {
  command: string;
  runsDir: string;
  maxCostUsd: number | null;
  sandbox: Sandbox;
  tools: ClaudeToolsConfig;
  system: Record<string, string>;
  env: Record<string, string>;
  commandEnv: Record<string, string>;
  extraArgs?: string[];
}

export class ClaudeCodeHarness implements Harness {
  readonly #options: ClaudeCodeHarnessOptions;

  constructor(options: ClaudeCodeHarnessOptions) {
    this.#options = options;
  }

  open({ runId }: HarnessRunSetup): HarnessRun {
    const dir = join(this.#options.runsDir, runId);
    return new ClaudeCodeRun(this.#options, dir);
  }
}

class ClaudeCodeRun implements HarnessRun {
  readonly #options: ClaudeCodeHarnessOptions;
  readonly #dir: string;
  #catalog: SkillCatalog | null = null;

  constructor(options: ClaudeCodeHarnessOptions, dir: string) {
    this.#options = options;
    this.#dir = dir;
  }

  async identity(): Promise<HarnessIdentity> {
    const { command, system, extraArgs = [] } = this.#options;
    const output = await versionOutput(command, system);
    const version = output.split(/\s+/)[0] ?? '';
    return { version: version === '' ? null : version, args: [...extraArgs] };
  }

  async prepare({ workDir, checkout, prompt }: HarnessInvocation): Promise<FingerprintBasis> {
    if (checkout !== undefined) {
      const catalog = claudeCodeCatalog(checkout.root);
      requireClaudeCodeSkill(catalog, prompt);
      this.#catalog = catalog;
    }
    return {
      settings: claudeCodeSettingsHash(),
      skills: checkout === undefined ? null : claudeCodeSkillsHash(workDir),
      agents: claudeCodeAgentsHash(workDir),
      commands: claudeCodeCommandsHash(workDir),
      instructions: { hash: claudeCodeInstructionsHash(workDir) },
      normalize: claudeCodeNormalizer({ workDir, configDir: this.#configDir }),
    };
  }

  get #configDir(): string {
    return join(this.#dir, 'config');
  }

  async *run(
    invocation: HarnessInvocation,
    sinks: HarnessSinks,
  ): AsyncIterable<HarnessOutput> {
    const {
      command,
      sandbox,
      tools,
      system,
      env,
      commandEnv,
      maxCostUsd,
      extraArgs = [],
    } = this.#options;
    const configDir = this.#configDir;
    const bodiesDir = join(this.#dir, 'bodies');
    const ownedDir = join(this.#dir, 'owned');
    const sharedDir = join(this.#dir, 'shared');
    for (const dir of [configDir, bodiesDir, ownedDir, sharedDir]) {
      mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR });
    }
    const owned = writeClaudeCodeConfig({
      dir: ownedDir,
      workDir: invocation.workDir,
      shell: { bash: tools.bash, client: tools.client },
    });
    const harnessOnly = claudeCodeEnv({}, configDir, bodiesDir, {
      CLAUDE_CODE_TMPDIR: sharedDir,
      CLAUDE_CODE_SHELL: tools.bash,
      CLAUDE_CODE_SHELL_PREFIX: tools.client,
      CLAUDE_CODE_USE_BEDROCK: '0',
      CLAUDE_CODE_USE_VERTEX: '0',
    });
    const harnessEnv = underDevShell(
      undefined,
      system,
      claudeCodeEnv(env, configDir, bodiesDir, harnessOnly),
    );
    try {
      yield* runHarnessProcess({
        sandbox,
        workspace: {
          workDir: invocation.workDir,
          ...(invocation.readOnlyPaths === undefined ? {} : { readOnlyPaths: invocation.readOnlyPaths }),
        },
        tools: {
          config: tools,
          env: underDevShell(invocation.devShell, system, withoutCredentials(commandEnv)),
          withheld: [
            ...Object.keys(harnessOnly),
            ...Object.keys(env).filter((name) => !(name in commandEnv)),
          ],
          writableDirs: [sharedDir],
        },
        harness: {
          name: 'claude',
          command: realCommand(command),
          args: claudeCodeArgs(invocation, {
            maxCostUsd,
            extraArgs,
            settings: owned.settings,
            plugin: owned.plugin,
          }),
          env: {
            ...harnessEnv,
            PATH: [tools.gitShimDir, harnessEnv.PATH].filter((entry) => entry !== undefined).join(':'),
          },
          writableDirs: [configDir, bodiesDir, sharedDir],
          readOnlyPaths: [ownedDir],
          input: invocation.prompt,
          layout: {
            readOnlyHome: true,
            lockedFiles: [
              { source: owned.settings, at: join(configDir, 'settings.json') },
              { source: owned.instructions, at: join(configDir, 'CLAUDE.md') },
            ],
          },
        },
        stream: new ClaudeCodeStream(sinks, new RecordedBodies(bodiesDir)),
        cutBy: killedWithItsCommand,
        skillLoads:
          this.#catalog === null ? null : new SkillLoadTracker(this.#catalog),
        prompt: invocation.prompt,
        stop: sinks.stop,
      });
    } finally {
      rmSync(this.#dir, { recursive: true, force: true });
    }
  }
}
