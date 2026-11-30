import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import {
  errorMessage,
  SkillLoadTracker,
  type CacheWarmEvent,
  type CompactionCall,
  type CompactionEvent,
  type HarnessEvent,
  type HarnessOutput,
  type MessageEvent,
  type RetryEvent,
  type TokenUsage,
  type ToolCallEvent,
  type ToolResultEvent,
} from '@forge/shared';
import {
  SUBAGENT_INVOCATION_ENV,
  SUBAGENT_TOOL,
  type SubagentInvocation,
  type SubagentUpdate,
} from '@forge/pi-subagent';
import { REQUEST_RECORD_FD_ENV } from '@forge/pi-request-record';
import {
  piSkillsHash,
  requireSkill,
  resolvePiCheckout,
  type PiCheckout,
  type SkillLoader,
} from './pi-checkout.ts';
import { replacingPaths } from './fingerprint.ts';
import { underDevShell } from './devshell.ts';
import type { ToolsConfig } from './environment.ts';
import {
  NON_JSON_EXCERPT_CHARS,
  nonEmpty,
  realCommand,
  versionOutput,
} from './harness-process.ts';
import type { OpenAgentDir } from './agent-dir.ts';
import { PI_PROVIDER } from './provider.ts';
import {
  REQUEST_RECORD_FD,
  spawnSandboxed,
  type Sandbox,
} from './sandbox.ts';
import { InFlightCalls, signalDeathField, signalDeathReport } from './in-flight.ts';
import type { Setup } from './setup.ts';
import { startToolsSandbox } from './tools-sandbox.ts';
import { tokenCount } from './token-count.ts';
import {
  NARRATION_INSTRUCTION,
  UNATTENDED_INSTRUCTION,
  type Harness,
  type FingerprintBasis,
  type HarnessIdentity,
  type HarnessInvocation,
  type HarnessRun,
  type HarnessRunSetup,
  type HarnessSinks,
  type RawEventSink,
  type RequestRecordSink,
} from './harness.ts';

const appended = (prompt: string): string[] => ['--append-system-prompt', prompt];

const projectInstructionArgs = (path: string): string[] => [
  ...appended(
    `<project_context>\n\nProject-specific instructions and guidelines:\n\n<project_instructions path="${path}">`,
  ),
  ...appended(path),
  ...appended('</project_instructions>\n\n</project_context>'),
];

const checkoutArgs = (checkout: PiCheckout, instruction: string): string[] => [
  ...checkout.skillPaths.flatMap((path) => ['--skill', path]),
  ...(checkout.systemPrompt === null
    ? []
    : ['--system-prompt', checkout.systemPrompt]),
  ...(checkout.appendSystemPrompt === null
    ? []
    : appended(checkout.appendSystemPrompt)),
  ...(checkout.projectInstructions === null
    ? []
    : projectInstructionArgs(checkout.projectInstructions)),
  ...appended(instruction),
];

export interface PiExtensions {
  subagent: string;
  modelDefaultReasoning: string;
  requestRecord: string;
}

const reasoningArgs = (
  invocation: HarnessInvocation,
  extensions: PiExtensions,
): string[] =>
  invocation.reasoningEffort === undefined
    ? ['-e', extensions.modelDefaultReasoning]
    : ['--thinking', invocation.reasoningEffort];

const contractArgs = (
  invocation: HarnessInvocation,
  extensions: PiExtensions,
  checkout: PiCheckout | null,
): string[] => [
  '--mode',
  'json',
  '--no-session',
  '--no-extensions',
  '--no-skills',
  '--no-prompt-templates',
  '--no-themes',
  '--no-context-files',
  '--no-approve',
  '--offline',
  '--provider',
  PI_PROVIDER,
  '--model',
  invocation.model,
  ...reasoningArgs(invocation, extensions),
  '-e',
  extensions.requestRecord,
  ...(checkout === null
    ? invocation.instruction === undefined
      ? []
      : appended(invocation.instruction)
    : checkoutArgs(checkout, invocation.instruction ?? UNATTENDED_INSTRUCTION)),
  ...appended(NARRATION_INSTRUCTION),
];

const UNTRUSTED_PROJECT_CONFIG = [
  '.pi/settings.json',
  '.pi/mcp.json',
  '.pi/extensions',
  '.pi/prompts',
  '.pi/themes',
];

const present = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

const warnUnloadedProjectConfig = (checkout: PiCheckout | null): void => {
  if (checkout === null) {
    return;
  }
  for (const path of UNTRUSTED_PROJECT_CONFIG) {
    if (present(join(checkout.root, path))) {
      process.stderr.write(
        `the checkout's ${path} is not loaded by forge, as pi runs without trusting the project\n`,
      );
    }
  }
};

const SKILL_COMMAND = /^\/([^ ]+)([\s\S]*)$/;

const skillCommandIn = (prompt: string): { name: string; rest: string } | null => {
  const command = SKILL_COMMAND.exec(prompt);
  return command === null ? null : { name: command[1] ?? '', rest: command[2] ?? '' };
};

const piPrompt = (prompt: string, checkout: PiCheckout | null): string => {
  const command = skillCommandIn(prompt);
  return checkout === null || command === null
    ? prompt
    : `/skill:${command.name}${command.rest}`;
};

export const piArgs = (
  invocation: HarnessInvocation,
  extensions: PiExtensions,
  extraArgs: string[] = [],
  checkout: PiCheckout | null = null,
): string[] => [
  ...contractArgs(invocation, extensions, checkout),
  '-e',
  extensions.subagent,
  ...extraArgs,
  piPrompt(invocation.prompt, checkout),
];

export const piEnv = (agentDir: string): NodeJS.ProcessEnv => ({
  PI_CODING_AGENT_DIR: agentDir,
  [REQUEST_RECORD_FD_ENV]: String(REQUEST_RECORD_FD),
});

const SUBAGENT_SYSTEM_PROMPT = [
  'You are a sub-agent. Another agent delegated the task below to you, and nobody will answer questions while you work on it.',
  'Narrate as instructed while you work.',
  'Only your final message is returned to the agent that delegated the task, so make it a complete, self-contained report of what you did and found.',
  'You cannot spawn sub-agents.',
].join(' ');

export const subagentInvocation = (
  command: string,
  invocation: HarnessInvocation,
  extensions: PiExtensions,
  checkout: PiCheckout | null = null,
): SubagentInvocation => ({
  argv: [command, ...contractArgs(invocation, extensions, checkout)],
  systemPrompt: SUBAGENT_SYSTEM_PROMPT,
  requestRecordFd: REQUEST_RECORD_FD,
});

interface PiUsage {
  input: unknown;
  output: unknown;
  cacheRead: unknown;
  cacheWrite: unknown;
}

interface PiContent {
  type: string;
  text?: string;
  thinking?: string;
  id?: unknown;
  name?: unknown;
  arguments?: unknown;
}

interface PiMessage {
  role: string;
  content: PiContent[];
  usage: PiUsage;
  stopReason: string;
  errorMessage?: string;
  responseId?: unknown;
  timestamp?: unknown;
}

interface PiToolResult {
  content?: PiContent[];
}

interface PiSummaryCall {
  responseId?: unknown;
  usage?: Partial<PiUsage>;
}

interface PiCompactionResult {
  summary?: unknown;
  tokensBefore?: unknown;
  estimatedTokensAfter?: unknown;
}

interface PiUsageEntry {
  type?: string;
  kind?: string;
  usage?: Partial<PiUsage>;
  responseId?: unknown;
}

interface PiLine {
  type?: string;
  entry?: PiUsageEntry;
  id?: string;
  message?: PiMessage;
  willRetry?: boolean;
  attempt?: unknown;
  maxAttempts?: unknown;
  delayMs?: unknown;
  errorMessage?: unknown;
  reason?: unknown;
  aborted?: unknown;
  result?: PiToolResult & PiCompactionResult;
  calls?: unknown;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  partialResult?: { details?: Partial<SubagentUpdate> };
}

const FAILED_STOP_REASONS = new Set(['error', 'aborted']);

const textOf = (content: PiContent[]): string =>
  content
    .flatMap((part) =>
      part.type === 'text' && part.text !== undefined ? [part.text] : [],
    )
    .join('');

const thinkingOf = (content: PiContent[]): { thinking?: string } => {
  const thinking = content
    .flatMap((part) =>
      part.type === 'thinking' && part.thinking !== undefined && part.thinking !== ''
        ? [part.thinking]
        : [],
    )
    .join('\n\n');
  return thinking === '' ? {} : { thinking };
};

const timestampOf = (time: unknown): { timestamp?: string } => {
  const date = new Date(typeof time === 'number' ? time : Number.NaN);
  return Number.isNaN(date.getTime()) ? {} : { timestamp: date.toISOString() };
};

const scoped = (subagent: string | undefined): { subagent?: string } =>
  subagent === undefined ? {} : { subagent };

const assistantMessage = (
  message: PiMessage,
  subagent: string | undefined,
): MessageEvent => {
  const stopReason = nonEmpty(message.stopReason);
  const error = nonEmpty(message.errorMessage);
  return {
    type: 'message',
    role: 'assistant',
    text: textOf(message.content),
    ...thinkingOf(message.content),
    ...timestampOf(message.timestamp),
    ...(stopReason === null ? {} : { stopReason }),
    ...(error === null ? {} : { error }),
    usage: tokenUsage(message.usage),
    generationId: generationIdOf(message.responseId),
    ...scoped(subagent),
  };
};

const toolCalls = (
  message: PiMessage,
  subagent: string | undefined,
): ToolCallEvent[] =>
  message.content.flatMap((part) =>
    part.type === 'toolCall' &&
    typeof part.id === 'string' &&
    typeof part.name === 'string'
      ? [
          {
            type: 'tool_call',
            id: part.id,
            name: part.name,
            arguments: part.arguments ?? {},
            ...scoped(subagent),
          },
        ]
      : [],
  );

const toolResult = (
  event: PiLine,
  subagent: string | undefined,
): ToolResultEvent[] =>
  event.toolCallId === undefined
    ? []
    : [
        {
          type: 'tool_result',
          id: event.toolCallId,
          isError: event.isError === true,
          text: textOf(event.result?.content ?? []),
          ...scoped(subagent),
        },
      ];

const retry = (event: PiLine, subagent: string | undefined): RetryEvent => ({
  type: 'retry',
  attempt: tokenCount(event.attempt),
  maxAttempts: tokenCount(event.maxAttempts),
  delayMs: tokenCount(event.delayMs),
  error: nonEmpty(event.errorMessage),
  ...scoped(subagent),
});

const compactionError = (event: PiLine): string | null =>
  event.aborted === true
    ? 'compaction was aborted'
    : nonEmpty(event.errorMessage);

const tokenUsage = (usage: Partial<PiUsage> | undefined): TokenUsage => ({
  inputTokens: tokenCount(usage?.input) ?? 0,
  outputTokens: tokenCount(usage?.output) ?? 0,
  cacheReadTokens: tokenCount(usage?.cacheRead) ?? 0,
  cacheWriteTokens: tokenCount(usage?.cacheWrite) ?? 0,
});

const generationIdOf = (responseId: unknown): string | null =>
  typeof responseId === 'string' && responseId.length > 0 ? responseId : null;

const compactionCalls = (calls: unknown): CompactionCall[] =>
  (Array.isArray(calls) ? (calls as PiSummaryCall[]) : []).flatMap((call) =>
    typeof call === 'object' && call !== null
      ? [
          {
            generationId: generationIdOf(call.responseId),
            usage: tokenUsage(call.usage),
          },
        ]
      : [],
  );

const withCalls = (calls: CompactionCall[]): { calls?: CompactionCall[] } =>
  calls.length === 0 ? {} : { calls };

const compaction = (
  event: PiLine,
  subagent: string | undefined,
): CompactionEvent => ({
  type: 'compaction',
  reason: nonEmpty(event.reason),
  tokensBefore: tokenCount(event.result?.tokensBefore),
  tokensAfter: tokenCount(event.result?.estimatedTokensAfter),
  summary: nonEmpty(event.result?.summary),
  error: compactionError(event),
  ...withCalls(compactionCalls(event.calls)),
  ...scoped(subagent),
});

const cacheWarm = (
  entry: PiUsageEntry | undefined,
  subagent: string | undefined,
): CacheWarmEvent[] =>
  entry?.type === 'usage' && entry.kind === 'cache_warm'
    ? [
        {
          type: 'cache_warm',
          generationId: generationIdOf(entry.responseId),
          usage: tokenUsage(entry.usage),
          ...scoped(subagent),
        },
      ]
    : [];

const parseLine = (line: string): PiLine | null => {
  try {
    return JSON.parse(line) as PiLine;
  } catch {
    return null;
  }
};

const subagentEventOf = (event: PiLine): PiLine | undefined =>
  event.toolName === SUBAGENT_TOOL
    ? (event.partialResult?.details?.event as PiLine | undefined)
    : undefined;

const isStreamed = (event: PiLine | undefined): boolean =>
  event?.type === 'message_update' ||
  (event?.type === 'tool_execution_update' &&
    event.toolName !== SUBAGENT_TOOL);

class PiStream {
  readonly #rawEvents: RawEventSink;
  #sessionId: string | null = null;
  #ended = false;
  #lastAssistant: PiMessage | null = null;
  #malformed: string | null = null;

  constructor(rawEvents: RawEventSink) {
    this.#rawEvents = rawEvents;
  }

  get malformed(): boolean {
    return this.#malformed !== null;
  }

  translate(line: string): HarnessEvent[] {
    if (line.trim().length === 0) {
      return [];
    }
    const event = parseLine(line);
    if (event === null) {
      this.#malformed = `pi emitted non-JSON output: ${line.slice(0, NON_JSON_EXCERPT_CHARS)}`;
      return [];
    }
    if (!isStreamed(event) && !isStreamed(subagentEventOf(event))) {
      this.#rawEvents(event);
    }
    switch (event.type) {
      case 'session':
        this.#sessionId = event.id ?? null;
        return [];
      case 'message_end':
        if (event.message?.role !== 'assistant') {
          return [];
        }
        this.#lastAssistant = event.message;
        return this.#assistant(event.message, undefined);
      case 'tool_execution_end':
        return toolResult(event, undefined);
      case 'tool_execution_update':
        return this.#subagentEvent(event);
      case 'auto_retry_start':
        return [retry(event, undefined)];
      case 'compaction_end':
        return [compaction(event, undefined)];
      case 'entry_appended':
        return cacheWarm(event.entry, undefined);
      case 'agent_start':
        this.#ended = false;
        return [];
      case 'agent_end':
        this.#ended = event.willRetry === false;
        return [];
      default:
        return [];
    }
  }

  #assistant(message: PiMessage, subagent: string | undefined): HarnessEvent[] {
    return [assistantMessage(message, subagent), ...toolCalls(message, subagent)];
  }

  #subagentEvent(event: PiLine): HarnessEvent[] {
    const child = subagentEventOf(event);
    if (child === undefined || event.toolCallId === undefined) {
      return [];
    }
    switch (child.type) {
      case 'tool_execution_end':
        return toolResult(child, event.toolCallId);
      case 'auto_retry_start':
        return [retry(child, event.toolCallId)];
      case 'compaction_end':
        return [compaction(child, event.toolCallId)];
      case 'entry_appended':
        return cacheWarm(child.entry, event.toolCallId);
      case 'message_end':
        return child.message?.role === 'assistant'
          ? this.#assistant(child.message, event.toolCallId)
          : [];
      default:
        return [];
    }
  }

  result(exitFailure: Error | null, calls: InFlightCalls): HarnessEvent {
    const death = signalDeathReport(exitFailure, calls);
    const error = this.#malformed ?? death?.error ?? exitFailure?.message ?? this.#error();
    return {
      type: 'result',
      status: error === null ? 'success' : 'error',
      sessionId: this.#sessionId,
      error,
      ...signalDeathField(death, error),
    };
  }

  #error(): string | null {
    if (!this.#ended) {
      return 'pi stream ended without a final agent_end';
    }
    const last = this.#lastAssistant;
    if (last === null || !FAILED_STOP_REASONS.has(last.stopReason)) {
      return null;
    }
    return last.errorMessage ?? `pi stopped with reason '${last.stopReason}'`;
  }
}

const definitionHash = (line: unknown): string | null => {
  const { type, hash } = line as { type?: unknown; hash?: unknown };
  return (type === 'system_prompt' || type === 'tools') && typeof hash === 'string'
    ? hash
    : null;
};

const recordLines = async (
  record: Readable,
  sink: RequestRecordSink,
): Promise<void> => {
  const defined = new Set<string>();
  for await (const line of createInterface({ input: record, crlfDelay: Infinity })) {
    if (line.trim().length === 0) continue;
    const parsed: unknown = parseLine(line);
    if (typeof parsed !== 'object' || parsed === null) {
      process.stderr.write(
        `pi wrote a ${line.length}-character request record line that is not a JSON object, so it was dropped\n`,
      );
      continue;
    }
    const hash = definitionHash(parsed);
    if (hash !== null) {
      if (defined.has(hash)) continue;
      defined.add(hash);
    }
    sink(parsed);
  }
};

export interface PiHarnessOptions {
  command: string;
  openAgentDir: OpenAgentDir;
  extensions: PiExtensions;
  sandbox: Sandbox;
  tools: ToolsConfig;
  system: Record<string, string>;
  env: Record<string, string>;
  commandEnv: Record<string, string>;
  loadSkills: () => Promise<SkillLoader>;
  extraArgs?: string[];
}

export class PiHarness implements Harness {
  readonly #options: PiHarnessOptions;

  constructor(options: PiHarnessOptions) {
    this.#options = options;
  }

  open({ runId, model, listedModel }: HarnessRunSetup): HarnessRun {
    if (listedModel?.contextWindow == null) {
      process.stderr.write(
        `run ${runId}: OpenRouter lists no context window for ${model}, so pi starts without its listed details\n`,
      );
    }
    const agentDir = this.#options.openAgentDir(runId, model, listedModel);
    return new PiRun(this.#options, agentDir);
  }
}

class PiRun implements HarnessRun {
  readonly #command: string;
  readonly #extensions: PiExtensions;
  readonly #sandbox: Sandbox;
  readonly #tools: ToolsConfig;
  readonly #extraArgs: string[];
  readonly #system: Record<string, string>;
  readonly #env: Record<string, string>;
  readonly #commandEnv: Record<string, string>;
  readonly #agentDir: string;
  readonly #loadSkills: () => Promise<SkillLoader>;
  #checkout: PiCheckout | null = null;

  constructor(options: PiHarnessOptions, agentDir: string) {
    this.#loadSkills = options.loadSkills;
    this.#command = options.command;
    this.#extensions = options.extensions;
    this.#sandbox = options.sandbox;
    this.#tools = options.tools;
    this.#extraArgs = options.extraArgs ?? [];
    this.#system = options.system;
    this.#env = options.env;
    this.#commandEnv = options.commandEnv;
    this.#agentDir = agentDir;
  }

  async identity(): Promise<HarnessIdentity> {
    const version = await versionOutput(this.#command, {
      ...this.#system,
      PI_CODING_AGENT_DIR: this.#agentDir,
    });
    return { version: version === '' ? null : version, args: [...this.#extraArgs] };
  }

  async prepare({ workDir, checkout, prompt }: HarnessInvocation, setup: Setup): Promise<FingerprintBasis> {
    const normalize = replacingPaths([[workDir, '<work dir>']]);
    if (checkout === undefined) {
      return { settings: null, skills: null, normalize };
    }
    const loadSkills = await this.#loadSkills();
    setup.signal.throwIfAborted();
    const resolved = await resolvePiCheckout(checkout.root, loadSkills);
    const command = skillCommandIn(prompt);
    if (command !== null) {
      requireSkill(resolved, command.name);
    }
    this.#checkout = resolved;
    return { settings: null, skills: piSkillsHash(resolved), normalize };
  }

  async *run(
    invocation: HarnessInvocation,
    sinks: HarnessSinks,
  ): AsyncIterable<HarnessOutput> {
    const skillLoads =
      this.#checkout === null ? null : new SkillLoadTracker(this.#checkout);
    const promptLoad = skillLoads?.observePrompt(invocation.prompt) ?? null;
    if (promptLoad !== null) yield { type: 'skill_load', ...promptLoad };
    const stream = new PiStream(sinks.rawEvent);
    const inFlight = new InFlightCalls();
    const command = realCommand(this.#command);
    warnUnloadedProjectConfig(this.#checkout);
    const args = piArgs(invocation, this.#extensions, this.#extraArgs, this.#checkout);
    const harnessOnly = {
      ...piEnv(this.#agentDir),
      [SUBAGENT_INVOCATION_ENV]: JSON.stringify(
        subagentInvocation(command, invocation, this.#extensions, this.#checkout),
      ),
    };
    const tools = startToolsSandbox({
      sandbox: this.#sandbox,
      tools: this.#tools,
      workDir: invocation.workDir,
      ...(invocation.readOnlyPaths === undefined ? {} : { readOnlyPaths: invocation.readOnlyPaths }),
      env: underDevShell(invocation.devShell, this.#system, this.#commandEnv),
      withheld: [
        ...Object.keys(harnessOnly),
        ...Object.keys(this.#env).filter((name) => !(name in this.#commandEnv)),
      ],
    });
    try {
      await tools.ready;
    } catch (cause) {
      await tools.stop();
      yield stream.result(cause instanceof Error ? cause : new Error(String(cause)), inFlight);
      return;
    }
    let spawned: ReturnType<typeof spawnSandboxed>;
    try {
      spawned = spawnSandboxed(this.#sandbox, command, args, {
        name: 'pi',
        workDir: invocation.workDir,
        agentDir: this.#agentDir,
        ...(invocation.readOnlyPaths === undefined ? {} : { readOnlyPaths: invocation.readOnlyPaths }),
        env: underDevShell(undefined, this.#system, {
          ...this.#env,
          ...harnessOnly,
        }),
        broker: { dir: tools.dir, role: 'workload' },
      });
    } catch (cause) {
      await tools.stop();
      throw cause;
    }
    const { child, stdout, requestRecord, exited: exit } = spawned;
    let toolsFailure: Error | null = null;
    let running = true;
    void tools.exited.then((failure) => {
      if (!running) return;
      toolsFailure = new Error(
        `the tools sandbox ended while the run was still going: ${failure?.message ?? 'its command broker exited'}`,
      );
      child.kill('SIGKILL');
    });

    const recordFailure = recordLines(requestRecord, sinks.requestRecord).then(
      () => null,
      (error: unknown) => {
        child.kill('SIGKILL');
        return { error };
      },
    );
    const killOnStop = (): void => {
      child.kill('SIGKILL');
    };
    if (sinks.stop.aborted) killOnStop();
    sinks.stop.addEventListener('abort', killOnStop, { once: true });
    let drained = false;
    let exitFailure: Error | null = null;
    try {
      const lines = createInterface({
        input: stdout,
        crlfDelay: Infinity,
      });
      for await (const line of lines) {
        const events = stream.translate(line);
        if (stream.malformed) {
          break;
        }
        for (const event of events) {
          inFlight.observe(event);
          const load = skillLoads?.observe(event) ?? null;
          if (load !== null) yield { type: 'skill_load', ...load };
          yield event;
        }
      }
      drained = !stream.malformed;
    } finally {
      sinks.stop.removeEventListener('abort', killOnStop);
      if (!drained) {
        child.kill('SIGKILL');
      }
      const harnessExit = await exit;
      running = false;
      await tools.stop();
      exitFailure = toolsFailure ?? harnessExit;
      await recordFailure;
    }

    const failure = await recordFailure;
    if (failure !== null) {
      throw failure.error;
    }
    yield stream.result(exitFailure, inFlight);
  }
}
