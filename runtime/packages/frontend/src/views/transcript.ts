import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { GenerationRecord, HarnessEvent, CompactionEvent, MessageEvent, ResultEvent, RetryEvent, RunSkillLoad, RunStatus, ToolCallEvent, ToolResultEvent } from '@forge/shared';
import { firstLine, formatTime, formatTokens } from '../format.ts';
import { PROSE, BLOCK, LABEL, type Rendered, INLINE_DISCLOSURE, ERROR_CALLOUT, BADGE, DISCLOSURE, CODE, EMPTY, renderStatus, type Cost, renderTokens, renderCost, STACK, renderMarkdownBody } from './shared.ts';

const PATH = 'm-0 whitespace-pre-wrap break-words font-mono text-[0.85rem]';

const MESSAGE_TONE = new Map([
  ['prompt', { border: 'border-accent/50', label: 'text-accent-text' }],
  ['report', { border: 'border-fg/35', label: 'text-muted' }],
  ['error', { border: 'border-error', label: 'text-error' }],
]);

const DEFAULT_TONE = { border: 'border-line', label: 'text-muted' };

const renderText = (
  kind: string,
  text: string,
  textClass: string = PROSE,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const tone = MESSAGE_TONE.get(kind) ?? DEFAULT_TONE;
  return html`<article class="${BLOCK} ${tone.border} px-4 py-3" data-message="${kind}">
    <header class="${LABEL} mb-1.5 ${tone.label}">${kind}</header>
    <pre class="${textClass}">${text}</pre>
  </article>`;
};

const renderCard = (
  kind: string,
  meta: Rendered,
  body: Rendered,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const tone = MESSAGE_TONE.get(kind) ?? DEFAULT_TONE;
  return html`<article class="${BLOCK} ${tone.border} px-4 py-3" data-message="${kind}">
    <header class="${LABEL} mb-1.5 flex items-baseline gap-3 ${tone.label}">${kind === 'prompt' ? 'Prompt' : kind}${meta}</header>
    ${body}
  </article>`;
};

const renderProse = (
  kind: string,
  text: string,
): HtmlEscapedString | Promise<HtmlEscapedString> => renderCard(kind, '', renderMarkdownBody(text));

const MESSAGE_META = 'ml-auto shrink-0 whitespace-nowrap text-xs font-normal normal-case tracking-normal text-muted tabular-nums';

const renderMessageMeta = ({ timestamp, stopReason }: MessageEvent, timeZone: string): Rendered => {
  if (timestamp === undefined && stopReason === undefined) return '';
  const parts = [
    timestamp === undefined ? '' : html`<time datetime="${timestamp}" title="${timestamp}">${formatTime(timestamp, timeZone)}</time>`,
    stopReason === undefined ? '' : html`<span data-stop-reason>${stopReason}</span>`,
  ].filter((part) => part !== '');
  return html`<span class="${MESSAGE_META}" data-message-meta>${parts.map((part, index) => (index === 0 ? part : html` · ${part}`))}</span>`;
};

const THINKING = 'm-0 mt-1.5 max-w-[80ch] whitespace-pre-wrap break-words border-l-2 border-line pl-3 font-sans text-[0.85rem] text-muted';

const renderThinking = (thinking: string | undefined): Rendered =>
  thinking === undefined
    ? ''
    : html`<details class="mt-2" data-thinking>
        <summary class="${INLINE_DISCLOSURE} inline-flex font-semibold">Thinking</summary>
        <pre class="${THINKING}">${thinking}</pre>
      </details>`;

const renderThinkingPreview = (thinking: string): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<details class="group/thinking" data-thinking data-thinking-preview>
    <summary class="${INLINE_DISCLOSURE} flex w-full"><span class="min-w-0 truncate italic text-muted group-open/thinking:hidden" data-thinking-first-line>${firstLine(thinking)}</span><span class="hidden font-semibold group-open/thinking:inline">Thinking</span></summary>
    <pre class="${THINKING}">${thinking}</pre>
  </details>`;

const renderMessageError = (error: string | undefined): Rendered =>
  error === undefined
    ? ''
    : html`<p class="${ERROR_CALLOUT} mt-2 whitespace-pre-wrap text-[0.9rem]" data-message-error>${error}</p>`;

const isThinkingOnly = (event: MessageEvent): event is MessageEvent & { thinking: string } =>
  event.text === '' && event.thinking !== undefined;

const messageBody = (event: MessageEvent): Rendered => {
  if (isThinkingOnly(event)) return renderThinkingPreview(event.thinking);
  if (event.text === '' && event.error !== undefined) return '';
  return html`${renderMarkdownBody(event.text)}${renderThinking(event.thinking)}`;
};

const renderMessage = (
  kind: string,
  event: MessageEvent,
  timeZone: string,
): HtmlEscapedString | Promise<HtmlEscapedString> =>
  renderCard(kind, renderMessageMeta(event, timeZone), html`${messageBody(event)}${renderMessageError(event.error)}`);

const renderReport = (
  report: ToolResultEvent,
  message: MessageEvent | undefined,
  timeZone: string,
): HtmlEscapedString | Promise<HtmlEscapedString> =>
  message === undefined ? renderProse('report', report.text) : renderMessage('report', message, timeZone);

const SUMMARY_KEYS = ['command', 'path', 'pattern', 'task'];

const summaryText = (args: unknown): unknown => {
  if (typeof args !== 'object' || args === null) {
    return args;
  }
  const fields = args as Record<string, unknown>;
  const values = [...SUMMARY_KEYS.map((key) => fields[key]), ...Object.values(fields)];
  return values.find((value) => typeof value === 'string');
};

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

const argumentSummary = (args: unknown): string => {
  const summary = summaryText(args);
  return typeof summary === 'string' ? oneLine(summary) : '';
};

const prettyArguments = (args: unknown): string =>
  typeof args === 'string' ? args : (JSON.stringify(args, null, 2) ?? '');

type ToolResults = Map<ToolCallEvent, ToolResultEvent>;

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

const toolName = (name: string, failed: boolean): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<span class="min-w-0 max-w-[70%] truncate font-mono text-[0.85rem] font-semibold ${failed ? 'text-error' : 'text-fg'}" data-tool-name title="${name}">${name}</span>`;

const ERROR_BADGE = html`<span class="${BADGE} ml-auto bg-error-soft text-error" data-badge="error">error</span>`;

const SUMMARY_CODE = 'min-w-0 flex-1 truncate font-mono text-[0.85rem] text-muted';

const renderToolCall = (
  call: ToolCallEvent,
  result: ToolResultEvent | undefined,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const summary = argumentSummary(call.arguments);
  const failed = result?.isError === true;
  return html`<details class="${BLOCK} ${failed ? 'border-error' : 'border-line'}" data-tool-call${failed ? html` data-failed` : ''}>
    <summary class="${DISCLOSURE}">
      ${toolName(call.name, failed)}
      <code class="${SUMMARY_CODE}" title="${summary}">${summary}</code>
      ${failed ? ERROR_BADGE : ''}
    </summary>
    <div class="flex flex-col gap-1.5 border-t border-line px-4 pt-3 pb-4">
      <header class="${LABEL}">Arguments</header>
      <pre class="${CODE}">${prettyArguments(call.arguments)}</pre>
      <header class="${LABEL} mt-2">Result</header>
      ${result === undefined
        ? html`<p class="${EMPTY}">No result recorded.</p>`
        : html`<pre class="${CODE}">${result.text}</pre>`}
    </div>
  </details>`;
};

const EVENT_NOTE = 'm-0 border-l-2 py-0.5 pl-3 text-[0.85rem] break-words';

const formatDelay = (ms: number): string => `${ms / 1000}s`;

const retryLabel = ({ attempt, maxAttempts }: RetryEvent): string => {
  if (attempt === null) return 'Retry';
  return maxAttempts === null ? `Retry ${attempt}` : `Retry ${attempt} of ${maxAttempts}`;
};

const renderRetry = (event: RetryEvent): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<p class="${EVENT_NOTE} border-warning text-warning" data-event="retry">${retryLabel(event)}${event.delayMs === null
    ? ''
    : ` in ${formatDelay(event.delayMs)}`}${event.error === null ? '' : `: ${event.error}`}</p>`;

const compactedTokens = ({ tokensBefore, tokensAfter }: CompactionEvent): string => {
  if (tokensBefore === null) return '';
  return tokensAfter === null
    ? `: from ${formatTokens(tokensBefore)} tokens`
    : `: ${formatTokens(tokensBefore)} → ${formatTokens(tokensAfter)} tokens`;
};

const renderCompaction = (event: CompactionEvent): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const reason = event.reason === null ? '' : ` (${event.reason})`;
  if (event.error !== null) {
    return html`<p class="${EVENT_NOTE} border-error text-error" data-event="compaction">Compaction failed${reason}: ${event.error}</p>`;
  }
  const label = `Compacted context${reason}${compactedTokens(event)}`;
  if (event.summary === null) {
    return html`<p class="${EVENT_NOTE} border-line text-muted" data-event="compaction">${label}</p>`;
  }
  return html`<details class="${BLOCK} border-line" data-event="compaction">
    <summary class="${DISCLOSURE} text-[0.85rem] text-muted">${label}</summary>
    <div class="border-t border-line px-4 pt-3 pb-4"><pre class="${PROSE} text-[0.85rem]">${event.summary}</pre></div>
  </details>`;
};

const renderEvent = (
  event: HarnessEvent,
  results: ToolResults,
  timeZone: string,
): Rendered => {
  switch (event.type) {
    case 'message':
      return renderMessage(event.role, event, timeZone);
    case 'tool_call':
      return renderToolCall(event, results.get(event));
    case 'tool_result':
      return '';
    case 'retry':
      return renderRetry(event);
    case 'compaction':
      return renderCompaction(event);
    case 'cache_warm':
      return '';
    case 'result':
      return html`<article class="${BLOCK} ${event.status === 'error' ? 'border-error' : 'border-line'} flex items-baseline gap-2.5 px-4 py-3" data-message="result">${renderStatus(event.status)}${event.error === null
        ? ''
        : html`<span class="min-w-0 break-words">${event.error}</span>`}</article>`;
  }
};

interface SubagentGroup {
  type: 'subagent';
  scope: string;
  call?: ToolCallEvent;
  events: ScopedEvent[];
}

type ScopedEvent = Exclude<HarnessEvent, ResultEvent>;

type TranscriptEntry = HarnessEvent | SubagentGroup;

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

const withoutToolOnlyPreambles = <T extends TranscriptEntry>(entries: T[]): T[] =>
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

const messageCount = (events: ScopedEvent[]): string => {
  const messages = events.filter((event) => event.type === 'message').length;
  return `${messages} ${messages === 1 ? 'message' : 'messages'}`;
};

const reportMessage = (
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

const narrationOf = (events: ScopedEvent[], report: ToolResultEvent | undefined): string | undefined => {
  const shown = withoutToolOnlyPreambles(events);
  return report?.isError === true ? undefined : latestNarration(shown, reportMessage(shown, report));
};

const renderTaskSummary = (task: string, narration: string | undefined): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<span class="flex min-w-0 flex-1 basis-40 flex-col">
    <span class="truncate text-[0.9rem]" data-subagent-task title="${oneLine(task)}">${oneLine(task)}</span>${narration === undefined
      ? ''
      : html`<span class="truncate text-[0.8rem] text-muted" data-subagent-narration title="${oneLine(narration)}">${oneLine(narration)}</span>`}
  </span>`;

const argumentFields = (args: unknown): Record<string, unknown> =>
  typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {};

const givenTask = (args: unknown): string | undefined => {
  const { task, prompt } = argumentFields(args);
  return [task, prompt].find((text): text is string => typeof text === 'string');
};

const taskText = (args: unknown): string => givenTask(args) ?? prettyArguments(args);

interface SubagentContext {
  results: ToolResults;
  generations: GenerationRecord[];
  runStatus: RunStatus;
  subscription: boolean;
  kinds: ReadonlyMap<string, string[]>;
  timeZone: string;
}

const subagentStatus = (
  report: ToolResultEvent | undefined,
  runStatus: RunStatus,
): RunStatus => {
  if (report !== undefined) return report.isError ? 'error' : 'success';
  return runStatus === 'running' || runStatus === 'interrupted' ? runStatus : 'error';
};

const subagentCost = (
  scope: string,
  generations: GenerationRecord[],
  runStatus: RunStatus,
  subscription: boolean,
): Cost => {
  if (subscription) return { costStatus: 'subscription', costUsd: 0, costEstimated: false, unconfirmedEstimateUsd: 0 };
  const own = generations.filter((generation) => generation.subagent === scope);
  const awaiting = own.filter(
    (generation) => generation.billedCostUsd === null && generation.givenUpAt === null,
  );
  const costEstimated =
    awaiting.length > 0 &&
    awaiting.every((generation) => generation.estimatedCostUsd !== null);
  const billed = own.reduce((sum, generation) => sum + (generation.billedCostUsd ?? 0), 0);
  const costUsd = costEstimated
    ? awaiting.reduce((sum, generation) => sum + (generation.estimatedCostUsd ?? 0), billed)
    : billed;
  const unconfirmedEstimateUsd = own
    .filter((generation) => generation.billedCostUsd === null && generation.givenUpAt !== null)
    .reduce((sum, generation) => sum + (generation.estimatedCostUsd ?? 0), 0);
  if (own.some((generation) => generation.givenUpAt !== null)) {
    return { costStatus: 'unconfirmed', costUsd, costEstimated, unconfirmedEstimateUsd };
  }
  if (
    runStatus === 'running' ||
    own.some((generation) => generation.billedCostUsd === null)
  ) {
    return { costStatus: 'pending', costUsd, costEstimated, unconfirmedEstimateUsd };
  }
  return { costStatus: 'billed', costUsd, costEstimated, unconfirmedEstimateUsd };
};

const KIND_CHIP = 'whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[0.75rem]';

const renderKinds = (kinds: string[] | undefined): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<span class="flex flex-wrap items-center gap-1.5" data-subagent-kinds>${kinds === undefined
    ? html`<span class="${KIND_CHIP} border-dashed border-line italic" data-subagent-kind>unclassified</span>`
    : kinds.map((kind) => html`<span class="${KIND_CHIP} border-line bg-raised text-fg" data-subagent-kind>${kind}</span>`)}</span>`;

const renderFigures = (
  scope: string,
  events: ScopedEvent[],
  shown: ScopedEvent[],
  report: ToolResultEvent | undefined,
  { generations, runStatus, subscription, kinds }: SubagentContext,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  let inputTokens = 0;
  let outputTokens = 0;
  for (const event of events) {
    if (event.type === 'message') {
      inputTokens += event.usage.inputTokens;
      outputTokens += event.usage.outputTokens;
    }
  }
  return html`<span class="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[0.8rem] tabular-nums text-muted" data-subagent-figures>
    ${renderKinds(kinds.get(scope))}
    ${renderStatus(subagentStatus(report, runStatus))}
    <span class="whitespace-nowrap" data-subagent-tokens>${renderTokens({ inputTokens, outputTokens })}</span>
    <span class="whitespace-nowrap" data-subagent-cost>${renderCost(subagentCost(scope, generations, runStatus, subscription))}</span>
    <span class="whitespace-nowrap">${messageCount(shown)}</span>
  </span>`;
};

const renderGroup = (
  frame: string,
  summary: Rendered,
  figures: Rendered,
  body: Rendered[],
): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<details class="${frame}" data-subagent-group>
    <summary class="${DISCLOSURE} flex-wrap">
      ${summary}
      ${figures}
    </summary>
    <div class="${STACK} rounded-b-[7px] border-t border-line bg-bg p-4 pt-3">
      ${body}
    </div>
  </details>`;

const renderSubagentCall = (
  call: ToolCallEvent,
  scope: string,
  events: ScopedEvent[],
  context: SubagentContext,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const report = context.results.get(call);
  const { results, timeZone } = context;
  const failed = report?.isError === true;
  const task = taskText(call.arguments);
  const { cwd } = argumentFields(call.arguments);
  const shown = withoutToolOnlyPreambles(events);
  const reported = reportMessage(shown, report);
  return html`<section class="${BLOCK} ${failed ? 'border-error' : 'border-line'}" data-subagent-call${failed ? html` data-failed` : ''}>
    <header class="flex items-center gap-2.5 px-4 py-2.5">
      ${toolName(call.name, failed)}
      ${failed ? ERROR_BADGE : ''}
    </header>
    ${renderGroup(
      'border-t border-line',
      renderTaskSummary(task, narrationOf(events, report)),
      renderFigures(scope, events, shown, report, context),
      [
        typeof cwd === 'string' ? renderText('cwd', cwd, PATH) : '',
        (givenTask(call.arguments) === undefined ? renderText : renderProse)('task', task),
        ...shown.filter((event) => event !== reported).map((event) => renderEvent(event, results, timeZone)),
        report === undefined
          ? html`<p class="${EMPTY}">No report recorded.</p>`
          : failed ? renderText('error', report.text) : renderReport(report, reported, timeZone),
      ],
    )}
  </section>`;
};

const renderSubagent = (
  { scope, call, events }: SubagentGroup,
  context: SubagentContext,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  if (call !== undefined) {
    return renderSubagentCall(call, scope, events, context);
  }
  const { results, timeZone } = context;
  const shown = withoutToolOnlyPreambles(events);
  return renderGroup(
    `${BLOCK} border-line`,
    html`<span class="${LABEL} whitespace-nowrap">Subagent</span>
      <code class="${SUMMARY_CODE}" title="${scope}">${scope}</code>`,
    renderFigures(scope, events, shown, undefined, context),
    shown.map((event) => renderEvent(event, results, timeZone)),
  );
};

const subagentKinds = (loads: RunSkillLoad[]): Map<string, string[]> => {
  const kinds = new Map<string, string[]>();
  for (const { skill, subagent } of loads) {
    if (subagent !== null) {
      kinds.set(subagent, [...(kinds.get(subagent) ?? []), skill].sort((a, b) => a.localeCompare(b)));
    }
  }
  return kinds;
};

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

export interface TranscriptItem {
  anchor: number;
  kinds: TranscriptFilter[];
  rendered: Rendered;
}

const failedCall = (call: ToolCallEvent | undefined, results: ToolResults): boolean =>
  call !== undefined && results.get(call)?.isError === true;

const kindsOf = (entry: TranscriptEntry, results: ToolResults): TranscriptFilter[] => {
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

const anchorOf = (entry: TranscriptEntry, positions: Map<HarnessEvent, number>): number => {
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

const renderAnchored = (anchor: number, rendered: Rendered): Rendered =>
  html`<div id="${anchorId(anchor)}" data-event-anchor="${anchor}" class="scroll-mt-4">${rendered}</div>`;

interface ListedEntries {
  entries: TranscriptEntry[];
  positions: Map<HarnessEvent, number>;
  results: ToolResults;
  prompt: MessageEvent | undefined;
}

const listedEntries = (events: HarnessEvent[]): ListedEntries => {
  const positions = new Map(events.map((event, index) => [event, index]));
  const results = toolResults(events);
  const first = events[0];
  const prompt = first?.type === 'message' && first.role === 'user' ? first : undefined;
  const entries = withoutToolOnlyPreambles(nestSubagents(withoutErrorReportedByResult(events, positions))).filter(isListed);
  return { entries, positions, results, prompt };
};

export const transcriptItems = (
  events: HarnessEvent[],
  generations: GenerationRecord[],
  runStatus: RunStatus,
  subscription: boolean,
  skillLoads: RunSkillLoad[],
  timeZone: string,
): TranscriptItem[] => {
  const { entries, positions, results, prompt } = listedEntries(events);
  const context: SubagentContext = { results, generations, runStatus, subscription, kinds: subagentKinds(skillLoads), timeZone };
  return entries.map((entry) => {
    const anchor = anchorOf(entry, positions);
    const rendered =
      entry.type === 'subagent'
        ? renderSubagent(entry, context)
        : entry === prompt
          ? renderMessage('prompt', entry, timeZone)
          : renderEvent(entry, results, timeZone);
    return { anchor, kinds: kindsOf(entry, results), rendered: renderAnchored(anchor, rendered) };
  });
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

export const renderTranscript = (
  events: HarnessEvent[],
  generations: GenerationRecord[],
  runStatus: RunStatus,
  subscription: boolean,
  skillLoads: RunSkillLoad[],
  timeZone: string,
): Rendered[] =>
  transcriptItems(events, generations, runStatus, subscription, skillLoads, timeZone).map(({ rendered }) => rendered);
