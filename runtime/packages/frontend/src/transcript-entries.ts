import type { CompactionEvent, HarnessEvent, MessageEvent, ResultEvent, RetryEvent, ToolCallEvent, ToolResultEvent } from '@forge/shared';
import { firstLine, formatTokens } from './format.ts';

export const isThinkingOnly = (event: MessageEvent): event is MessageEvent & { thinking: string } =>
  event.text === '' && event.thinking !== undefined;

const SUMMARY_KEYS = ['command', 'path', 'pattern', 'task'];

const summaryText = (args: unknown): unknown => {
  if (typeof args !== 'object' || args === null) {
    return args;
  }
  const fields = args as Record<string, unknown>;
  const values = [...SUMMARY_KEYS.map((key) => fields[key]), ...Object.values(fields)];
  return values.find((value) => typeof value === 'string');
};

export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export const argumentSummary = (args: unknown): string => {
  const summary = summaryText(args);
  return typeof summary === 'string' ? oneLine(summary) : '';
};

export const prettyArguments = (args: unknown): string =>
  typeof args === 'string' ? args : (JSON.stringify(args, null, 2) ?? '');

export type ToolResults = Map<ToolCallEvent, ToolResultEvent>;

const toolKey = ({ id, subagent }: ToolCallEvent | ToolResultEvent): string =>
  JSON.stringify([subagent ?? null, id]);

const toolResults = (events: HarnessEvent[]): ToolResults => {
  const unanswered = new Map<string, ToolCallEvent[]>();
  const results: ToolResults = new Map();
  for (const event of events) {
    if (event.type === 'tool_call') {
      const key = toolKey(event);
      unanswered.set(key, [...(unanswered.get(key) ?? []), event]);
    } else if (event.type === 'tool_result') {
      const call = unanswered.get(toolKey(event))?.shift();
      if (call !== undefined) {
        results.set(call, event);
      }
    }
  }
  return results;
};

const formatDelay = (ms: number): string => `${ms / 1000}s`;

const retryLabel = ({ attempt, maxAttempts }: RetryEvent): string => {
  if (attempt === null) return 'Retry';
  return maxAttempts === null ? `Retry ${attempt}` : `Retry ${attempt} of ${maxAttempts}`;
};

const compactedTokens = ({ tokensBefore, tokensAfter }: CompactionEvent): string => {
  if (tokensBefore === null) return '';
  return tokensAfter === null
    ? `: from ${formatTokens(tokensBefore)} tokens`
    : `: ${formatTokens(tokensBefore)} → ${formatTokens(tokensAfter)} tokens`;
};

export const retryText = (event: RetryEvent): string =>
  `${retryLabel(event)}${event.delayMs === null ? '' : ` in ${formatDelay(event.delayMs)}`}${event.error === null ? '' : `: ${event.error}`}`;

export const compactionText = (event: CompactionEvent): string => {
  const reason = event.reason === null ? '' : ` (${event.reason})`;
  return event.error === null ? `Compacted context${reason}${compactedTokens(event)}` : `Compaction failed${reason}: ${event.error}`;
};

export interface SubagentGroup {
  type: 'subagent';
  scope: string;
  call?: ToolCallEvent;
  events: ScopedEvent[];
}

export type ScopedEvent = Exclude<HarnessEvent, ResultEvent>;

export type TranscriptEntry = HarnessEvent | SubagentGroup;

const isToolCall = (entry: TranscriptEntry | undefined): boolean =>
  entry?.type === 'tool_call' ||
  (entry?.type === 'subagent' && entry.call !== undefined);

const isToolOnlyPreamble = (
  entry: TranscriptEntry,
  next: TranscriptEntry | undefined,
): boolean =>
  entry.type === 'message' &&
  entry.role === 'assistant' &&
  entry.text.length === 0 &&
  entry.thinking === undefined &&
  entry.error === undefined &&
  isToolCall(next);

export const withoutToolOnlyPreambles = <T extends TranscriptEntry>(entries: T[]): T[] =>
  entries.filter((entry, index) => !isToolOnlyPreamble(entry, entries[index + 1]));

const nestSubagents = (events: HarnessEvent[]): TranscriptEntry[] => {
  const calls = new Map<string, { call: ToolCallEvent; index: number }>();
  const groups = new Map<string, SubagentGroup>();
  const entries: TranscriptEntry[] = [];
  for (const event of events) {
    if (event.type === 'result' || event.subagent === undefined) {
      if (event.type === 'tool_call') {
        calls.set(event.id, { call: event, index: entries.length });
        groups.delete(event.id);
      }
      entries.push(event);
      continue;
    }
    let group = groups.get(event.subagent);
    if (group === undefined) {
      const spawner = calls.get(event.subagent);
      group = spawner === undefined
        ? { type: 'subagent', scope: event.subagent, events: [] }
        : { type: 'subagent', scope: event.subagent, call: spawner.call, events: [] };
      groups.set(event.subagent, group);
      if (spawner === undefined) {
        entries.push(group);
      } else {
        entries[spawner.index] = group;
      }
    }
    group.events.push(event);
  }
  return entries;
};

export const reportMessage = (
  events: ScopedEvent[],
  report: ToolResultEvent | undefined,
): MessageEvent | undefined => {
  const last = events.findLast(
    (event): event is MessageEvent => event.type === 'message' && event.role === 'assistant',
  );
  return last !== undefined && last.text === report?.text ? last : undefined;
};

const latestNarration = (
  events: ScopedEvent[],
  reported: MessageEvent | undefined,
): string | undefined =>
  events.findLast(
    (event): event is MessageEvent =>
      event.type === 'message' && event.role === 'assistant' && event !== reported && oneLine(event.text) !== '',
  )?.text;

export const narrationOf = (events: ScopedEvent[], report: ToolResultEvent | undefined): string | undefined => {
  const shown = withoutToolOnlyPreambles(events);
  return report?.isError === true ? undefined : latestNarration(shown, reportMessage(shown, report));
};

export const argumentFields = (args: unknown): Record<string, unknown> =>
  typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {};

export const givenTask = (args: unknown): string | undefined => {
  const { task, prompt } = argumentFields(args);
  return [task, prompt].find((text): text is string => typeof text === 'string');
};

export const taskText = (args: unknown): string => givenTask(args) ?? prettyArguments(args);

const withoutErrorReportedByResult = (events: HarnessEvent[], positions: Map<HarnessEvent, number>): HarnessEvent[] => {
  const result = events.find((event): event is ResultEvent => event.type === 'result');
  if (result === undefined || result.error === null) return events;
  const failed = events.findLastIndex(
    (event) => event.type === 'message' && event.role === 'assistant' && event.subagent === undefined,
  );
  const last = events[failed];
  if (last?.type !== 'message' || last.error !== result.error) return events;
  const { error: _reported, ...unreported } = last;
  if (last.text === '' && last.thinking === undefined) return events.filter((event) => event !== last);
  positions.set(unreported, positions.get(last) ?? 0);
  return events.map((event) => (event === last ? unreported : event));
};

export type TranscriptFilter = 'messages' | 'tools' | 'errors' | 'subagents';

const failedCall = (call: ToolCallEvent | undefined, results: ToolResults): boolean =>
  call !== undefined && results.get(call)?.isError === true;

export const kindsOf = (entry: TranscriptEntry, results: ToolResults): TranscriptFilter[] => {
  switch (entry.type) {
    case 'subagent':
      return failedCall(entry.call, results) || entry.events.some((event) => kindsOf(event, results).includes('errors'))
        ? ['subagents', 'errors']
        : ['subagents'];
    case 'message':
      return entry.error === undefined ? ['messages'] : ['messages', 'errors'];
    case 'tool_call':
      return failedCall(entry, results) ? ['tools', 'errors'] : ['tools'];
    case 'compaction':
      return entry.error === null ? [] : ['errors'];
    case 'result':
      return entry.status === 'error' ? ['errors'] : [];
    default:
      return [];
  }
};

const isListed = (entry: TranscriptEntry): boolean => entry.type !== 'tool_result' && entry.type !== 'cache_warm';

export const anchorOf = (entry: TranscriptEntry, positions: Map<HarnessEvent, number>): number => {
  const origin = entry.type === 'subagent' ? (entry.call ?? entry.events[0]) : entry;
  return (origin === undefined ? undefined : positions.get(origin)) ?? 0;
};

export const toolCallAnchor = (events: HarnessEvent[], id: string): number | null => {
  const { entries, positions } = listedEntries(events);
  const holds = (entry: TranscriptEntry): boolean =>
    entry.type === 'subagent'
      ? entry.events.some((inner) => inner.type === 'tool_call' && inner.id === id) || entry.call?.id === id
      : entry.type === 'tool_call' && entry.id === id;
  const holder = entries.find(holds);
  return holder === undefined ? null : anchorOf(holder, positions);
};

export const eventAnchors = (events: HarnessEvent[]): ((event: HarnessEvent) => number | null) => {
  const { entries, positions } = listedEntries(events);
  const listed = new Map<HarnessEvent, number>();
  for (const entry of entries) {
    const anchor = anchorOf(entry, positions);
    if (entry.type === 'subagent') {
      if (entry.call !== undefined) listed.set(entry.call, anchor);
      for (const inner of entry.events) listed.set(inner, anchor);
    } else {
      listed.set(entry, anchor);
    }
  }
  const anchors = [...new Set(listed.values())].sort((a, b) => a - b);
  return (event) => listed.get(event) ?? anchors.find((anchor) => anchor >= (positions.get(event) ?? Infinity)) ?? null;
};

export const anchorId = (anchor: number): string => `event-${anchor}`;

interface ListedEntries {
  entries: TranscriptEntry[];
  positions: Map<HarnessEvent, number>;
  results: ToolResults;
  prompt: MessageEvent | undefined;
}

export const listedEntries = (events: HarnessEvent[]): ListedEntries => {
  const positions = new Map(events.map((event, index) => [event, index]));
  const results = toolResults(events);
  const first = events[0];
  const prompt = first?.type === 'message' && first.role === 'user' ? first : undefined;
  const entries = withoutToolOnlyPreambles(nestSubagents(withoutErrorReportedByResult(events, positions))).filter(isListed);
  return { entries, positions, results, prompt };
};

export interface WidgetRow {
  anchor: number;
  kind: string;
  summary: string;
  narration?: string;
  text?: string;
  tool?: { name: string; argument: string };
  timestamp: string | undefined;
  failed: boolean;
}

const saidAs = (kind: string, said: string): Pick<WidgetRow, 'kind' | 'summary' | 'text'> => ({ kind, summary: firstLine(said), text: oneLine(said) });

const messageRow = (event: MessageEvent, prompt: MessageEvent | undefined): Pick<WidgetRow, 'kind' | 'summary' | 'text'> => {
  if (event === prompt) return saidAs('prompt', event.text);
  if (event.role === 'user') return saidAs('user', event.text);
  if (isThinkingOnly(event)) return saidAs('thinking', event.thinking);
  return saidAs('assistant', oneLine(event.text) === '' ? (event.error ?? '') : event.text);
};

const toolRow = (call: ToolCallEvent): Pick<WidgetRow, 'kind' | 'summary' | 'tool'> => {
  const tool = { name: call.name, argument: argumentSummary(call.arguments) };
  return { kind: 'tool', summary: [tool.name, tool.argument].filter((part) => part !== '').join(' '), tool };
};

const rowOf = (entry: TranscriptEntry, prompt: MessageEvent | undefined, results: ToolResults): Omit<WidgetRow, 'anchor' | 'failed'> => {
  switch (entry.type) {
    case 'subagent': {
      const narration = narrationOf(entry.events, entry.call === undefined ? undefined : results.get(entry.call));
      return {
        kind: 'subagent',
        summary: entry.call === undefined ? entry.scope : oneLine(taskText(entry.call.arguments)),
        ...(narration === undefined ? {} : { narration: oneLine(narration) }),
        timestamp: undefined,
      };
    }
    case 'message':
      return { ...messageRow(entry, prompt), timestamp: entry.timestamp };
    case 'tool_call':
      return { ...toolRow(entry), timestamp: undefined };
    case 'retry':
      return { kind: 'retry', summary: retryLabel(entry), timestamp: undefined };
    case 'compaction':
      return { kind: 'compaction', summary: entry.error === null ? 'Compacted context' : `Compaction failed: ${firstLine(entry.error)}`, timestamp: undefined };
    case 'result':
      return { kind: 'result', summary: entry.error === null ? entry.status : `${entry.status}: ${firstLine(entry.error)}`, timestamp: undefined };
    default:
      return { kind: entry.type, summary: '', timestamp: undefined };
  }
};

export const widgetRows = (events: HarnessEvent[]): WidgetRow[] => {
  const { entries, positions, results, prompt } = listedEntries(events);
  return entries.map((entry) => ({
    anchor: anchorOf(entry, positions),
    ...rowOf(entry, prompt, results),
    failed: kindsOf(entry, results).includes('errors'),
  }));
};
