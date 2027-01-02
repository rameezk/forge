import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { HarnessEvent, CompactionEvent, MessageEvent, RetryEvent, ToolCallEvent, ToolResultEvent } from '@forge/shared';
import { firstLine, formatTime } from '../format.ts';
import { anchorId, argumentSummary, compactionText, isThinkingOnly, oneLine, prettyArguments, retryText, type ToolResults } from '../transcript-entries.ts';
import type { FullTranscript, GatheredSubagent, SubagentCall, SubagentFigures } from '../full-transcript.ts';
import { PROSE, BLOCK, LABEL, type Rendered, INLINE_DISCLOSURE, ERROR_CALLOUT, BADGE, DISCLOSURE, CODE, EMPTY, renderStatus, renderTokens, renderCost, STACK, renderMarkdownBody } from './shared.ts';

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

const renderRetry = (event: RetryEvent): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<p class="${EVENT_NOTE} border-warning text-warning" data-event="retry">${retryText(event)}</p>`;

const renderCompaction = (event: CompactionEvent): HtmlEscapedString | Promise<HtmlEscapedString> => {
  if (event.error !== null) {
    return html`<p class="${EVENT_NOTE} border-error text-error" data-event="compaction">${compactionText(event)}</p>`;
  }
  const label = compactionText(event);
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

const renderTaskSummary = (task: string, narration: string | undefined): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<span class="flex min-w-0 flex-1 basis-40 flex-col">
    <span class="truncate text-[0.9rem]" data-subagent-task title="${oneLine(task)}">${oneLine(task)}</span>${narration === undefined
      ? ''
      : html`<span class="truncate text-[0.8rem] text-muted" data-subagent-narration title="${oneLine(narration)}">${oneLine(narration)}</span>`}
  </span>`;

interface SubagentContext {
  results: ToolResults;
  timeZone: string;
}

const KIND_CHIP = 'whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[0.75rem]';

const renderKinds = (kinds: string[] | undefined): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<span class="flex flex-wrap items-center gap-1.5" data-subagent-kinds>${kinds === undefined
    ? html`<span class="${KIND_CHIP} border-dashed border-line italic" data-subagent-kind>unclassified</span>`
    : kinds.map((kind) => html`<span class="${KIND_CHIP} border-line bg-raised text-fg" data-subagent-kind>${kind}</span>`)}</span>`;

const renderFigures = ({ kinds, status, inputTokens, outputTokens, cost, messages }: SubagentFigures): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<span class="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[0.8rem] tabular-nums text-muted" data-subagent-figures>
    ${renderKinds(kinds)}
    ${renderStatus(status)}
    <span class="whitespace-nowrap" data-subagent-tokens>${renderTokens({ inputTokens, outputTokens })}</span>
    <span class="whitespace-nowrap" data-subagent-cost>${renderCost(cost)}</span>
    <span class="whitespace-nowrap">${messages}</span>
  </span>`;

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
  { call, failed, task, taskGiven, cwd, narration, report, reportMessage }: SubagentCall,
  { events, figures }: GatheredSubagent,
  { results, timeZone }: SubagentContext,
): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<section class="${BLOCK} ${failed ? 'border-error' : 'border-line'}" data-subagent-call${failed ? html` data-failed` : ''}>
    <header class="flex items-center gap-2.5 px-4 py-2.5">
      ${toolName(call.name, failed)}
      ${failed ? ERROR_BADGE : ''}
    </header>
    ${renderGroup(
      'border-t border-line',
      renderTaskSummary(task, narration),
      renderFigures(figures),
      [
        cwd === undefined ? '' : renderText('cwd', cwd, PATH),
        (taskGiven ? renderProse : renderText)('task', task),
        ...events.map((event) => renderEvent(event, results, timeZone)),
        report === undefined
          ? html`<p class="${EMPTY}">No report recorded.</p>`
          : failed ? renderText('error', report.text) : renderReport(report, reportMessage, timeZone),
      ],
    )}
  </section>`;

const renderSubagent = (
  group: GatheredSubagent,
  context: SubagentContext,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const { scope, events, figures, spawned } = group;
  if (spawned !== undefined) {
    return renderSubagentCall(spawned, group, context);
  }
  const { results, timeZone } = context;
  return renderGroup(
    `${BLOCK} border-line`,
    html`<span class="${LABEL} whitespace-nowrap">Subagent</span>
      <code class="${SUMMARY_CODE}" title="${scope}">${scope}</code>`,
    renderFigures(figures),
    events.map((event) => renderEvent(event, results, timeZone)),
  );
};

const renderAnchored = (anchor: number, rendered: Rendered): Rendered =>
  html`<div id="${anchorId(anchor)}" data-event-anchor="${anchor}" class="scroll-mt-4">${rendered}</div>`;

export const transcriptItems = ({ rows, results, prompt }: FullTranscript, timeZone: string): Rendered[] => {
  const context: SubagentContext = { results, timeZone };
  return rows.map(({ anchor, entry }) => {
    const rendered =
      entry.type === 'subagent'
        ? renderSubagent(entry, context)
        : entry === prompt
          ? renderMessage('prompt', entry, timeZone)
          : renderEvent(entry, results, timeZone);
    return renderAnchored(anchor, rendered);
  });
};
