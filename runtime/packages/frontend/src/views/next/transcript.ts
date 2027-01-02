import type { MessageEvent, RunRecord, TicketTitle, ToolCallEvent, ToolResultEvent } from '@forge/shared';
import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { NextDisplay } from '../../display.ts';
import { firstLine, formatTokens } from '../../format.ts';
import { transcriptQuery, type FilterChoice, type FullTranscript, type GatheredEntry, type GatheredSubagent, type SubagentCall, type SubagentFigures, type TranscriptShow } from '../../full-transcript.ts';
import { renderMarkdown } from '../../markdown.ts';
import { isSettled } from '../../run-page.ts';
import { anchorId, argumentSummary, compactionText, isThinkingOnly, oneLine, prettyArguments, retryText, type ToolResults } from '../../transcript-entries.ts';
import { nextLayout } from './layout.ts';
import { LINK, renderCost, renderStatusChip } from './common.ts';
import { errorChip, renderTimeCell, renderToolHead, ROW_GRID, TOOL_BOX, TOOL_LINE, toolTone } from './transcript-rows.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const MARKER = "cursor-pointer list-none [&::-webkit-details-marker]:hidden before:inline-block before:w-3 before:shrink-0 before:text-center before:text-[0.65rem] before:text-muted before:content-['▶'] [[open]>&]:before:rotate-90";

const QUIET = `flex items-center gap-1.5 rounded-sm text-xs text-muted hover:text-fg ${MARKER}`;

const TEXT = 'm-0 whitespace-pre-wrap wrap-anywhere';

const CODE = `${TEXT} rounded-md bg-bg px-3 py-2.5 text-[12.5px] leading-relaxed`;

const LABEL = 'text-xs text-muted';

const KIND = 'whitespace-nowrap rounded-full border border-line px-2 py-0.5';

const MARKDOWN = 'prose prose-sm max-w-none wrap-anywhere text-[length:inherit] prose-run prose-pre:overflow-x-auto prose-pre:text-[12.5px] prose-code:text-[12.5px] prose-p:max-w-[110ch] prose-ul:max-w-[110ch] prose-ol:max-w-[110ch] prose-blockquote:max-w-[110ch] prose-headings:max-w-[110ch] prose-code:before:content-none prose-code:after:content-none';

const renderRow = (timestamp: string | undefined, body: Html, timeZone: string, attributes: Html): Html =>
  html`<div ${attributes} class="${ROW_GRID}">${renderTimeCell(timestamp, timeZone)}<div class="min-w-0 leading-5">${body}</div></div>`;

const renderThinking = (summary: Html, thinking: string, group: string): Html =>
  html`<details class="${group}" data-thinking>
    <summary class="${QUIET}">${summary}</summary>
    <pre class="${TEXT} mt-1.5 border-l-2 border-line pl-3 text-muted">${thinking}</pre>
  </details>`;

const renderThinkingPreview = (thinking: string): Html =>
  renderThinking(html`<span class="min-w-0 truncate italic group-open/thinking:hidden" data-thinking-first-line>${firstLine(thinking)}</span><span class="hidden font-semibold group-open/thinking:inline">Thinking</span>`, thinking, 'group/thinking');

const renderMarkdownBody = (text: string): Html =>
  html`<div class="${MARKDOWN}" data-markdown>${raw(renderMarkdown(text))}</div>`;

const renderMessageBody = (event: MessageEvent): Html | '' => {
  if (isThinkingOnly(event)) return renderThinkingPreview(event.thinking);
  if (event.text === '' && event.error !== undefined) return '';
  return html`${renderMarkdownBody(event.text)}
    ${event.thinking === undefined ? '' : renderThinking(html`<span class="font-semibold">Thinking</span>`, event.thinking, 'mt-2')}`;
};

const renderMessage = (kind: string, event: MessageEvent, timeZone: string): Html =>
  renderRow(
    event.timestamp,
    html`<p class="m-0 mb-1 flex items-baseline gap-3"><strong class="capitalize">${kind === 'prompt' ? 'Prompt' : kind}</strong>${event.stopReason === undefined ? '' : html`<span class="${LABEL}" data-stop-reason>${event.stopReason}</span>`}</p>
      ${renderMessageBody(event)}
      ${event.error === undefined ? '' : html`<p class="${TEXT} mt-2 rounded-lg bg-problem-soft px-3 py-2 text-problem" data-message-error>${event.error}</p>`}`,
    timeZone,
    html`data-message="${kind}"`,
  );

const renderTool = (call: ToolCallEvent, result: ToolResultEvent | undefined): Html => {
  const failed = result?.isError === true;
  const argument = argumentSummary(call.arguments);
  return html`<details class="${TOOL_BOX} ${toolTone(failed)}" data-tool-call${failed ? html` data-failed` : ''}>
    <summary class="${TOOL_LINE} ${MARKER} focus-visible:-outline-offset-2" title="${call.name} ${argument}">${renderToolHead(call.name, argument, failed)}</summary>
    <div class="flex flex-col gap-1.5 px-[11px] pt-1 pb-3">
      <span class="${LABEL}">Arguments</span>
      <pre class="${CODE}">${prettyArguments(call.arguments)}</pre>
      <span class="${LABEL} mt-2">Result</span>
      ${result === undefined ? html`<p class="m-0 text-muted">No result recorded.</p>` : html`<pre class="${CODE}">${result.text}</pre>`}
    </div>
  </details>`;
};

const renderNote = (kind: string, tone: string, text: string, timeZone: string): Html =>
  renderRow(undefined, html`<span class="wrap-anywhere ${tone}">${text}</span>`, timeZone, html`data-event="${kind}"`);

const renderLabelled = (kind: string, body: Html): Html =>
  html`<div class="${ROW_GRID}" data-message="${kind}">${renderTimeCell(undefined, '')}<div class="min-w-0 leading-5"><p class="m-0 mb-1"><strong class="capitalize">${kind}</strong></p>${body}</div></div>`;

const renderPlain = (kind: string, text: string): Html => renderLabelled(kind, html`<pre class="${TEXT}">${text}</pre>`);

const renderProse = (kind: string, text: string): Html => renderLabelled(kind, renderMarkdownBody(text));

const renderFigures = ({ kinds, status, inputTokens, outputTokens, cost, messages }: SubagentFigures): Html =>
  html`<span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted tabular-nums" data-subagent-figures>
    <span class="flex flex-wrap items-center gap-1.5" data-subagent-kinds>${kinds === undefined
      ? html`<span class="${KIND} border-dashed italic" data-subagent-kind>unclassified</span>`
      : kinds.map((kind) => html`<span class="${KIND} bg-raised text-fg" data-subagent-kind>${kind}</span>`)}</span>
    ${renderStatusChip(status)}
    <span class="whitespace-nowrap" data-subagent-tokens>${formatTokens(inputTokens)} in / ${formatTokens(outputTokens)} out</span>
    <span class="whitespace-nowrap" data-subagent-cost>${renderCost(cost)}</span>
    <span class="whitespace-nowrap">${messages}</span>
  </span>`;

const renderGroup = (summary: Html, figures: SubagentFigures, body: (Html | '')[]): Html =>
  html`<details data-subagent-group>
    <summary class="flex min-h-11 min-w-0 items-start gap-2.5 rounded-lg px-[11px] py-2 hover:brightness-115 focus-visible:-outline-offset-2 ${MARKER}">
      <span class="flex min-w-0 flex-1 flex-col gap-1.5">${summary}${renderFigures(figures)}</span>
    </summary>
    <div class="border-t border-line py-1.5">${body}</div>
  </details>`;

const renderSubagentCall = ({ call, failed, task, taskGiven, cwd, narration, report, reportMessage }: SubagentCall, { events, figures }: GatheredSubagent, results: ToolResults, timeZone: string): Html =>
  html`<div class="${TOOL_BOX} border ${failed ? 'border-problem' : 'border-line-strong'}" data-subagent-call${failed ? html` data-failed` : ''}>
    <p class="m-0 flex items-center gap-2.5 rounded-t-lg px-[11px] py-1.5 ${toolTone(failed)}"><span class="min-w-0 truncate font-bold ${failed ? 'text-problem' : ''}" data-tool-name>${call.name}</span>${errorChip(failed)}</p>
    ${renderGroup(
      html`<span class="truncate" data-subagent-task title="${oneLine(task)}">${oneLine(task)}</span>${narration === undefined ? '' : html`<span class="truncate text-xs text-muted" data-subagent-narration title="${oneLine(narration)}">${oneLine(narration)}</span>`}`,
      figures,
      [
        cwd === undefined ? '' : renderPlain('cwd', cwd),
        (taskGiven ? renderProse : renderPlain)('task', task),
        ...events.map((event) => renderEntry(event, undefined, results, timeZone)),
        report === undefined
          ? html`<p class="m-0 px-3.5 py-2.5 text-muted italic lg:px-4">No report recorded.</p>`
          : failed
            ? renderPlain('error', report.text)
            : reportMessage === undefined ? renderProse('report', report.text) : renderMessage('report', reportMessage, timeZone),
      ],
    )}
  </div>`;

const renderSubagent = (group: GatheredSubagent, results: ToolResults, timeZone: string): Html => {
  const { scope, events, figures, spawned } = group;
  if (spawned !== undefined) return renderSubagentCall(spawned, group, results, timeZone);
  return html`<div class="${TOOL_BOX} border border-line-strong">${renderGroup(
    html`<span class="flex min-w-0 items-baseline gap-2.5"><span class="font-bold">Subagent</span><code class="min-w-0 truncate text-[12.5px] text-muted" title="${scope}">${scope}</code></span>`,
    figures,
    events.map((event) => renderEntry(event, undefined, results, timeZone)),
  )}</div>`;
};

const renderEntry = (entry: GatheredEntry, prompt: MessageEvent | undefined, results: ToolResults, timeZone: string): Html | '' => {
  switch (entry.type) {
    case 'message':
      return renderMessage(entry === prompt ? 'prompt' : entry.role, entry, timeZone);
    case 'tool_call':
      return renderTool(entry, results.get(entry));
    case 'subagent':
      return renderSubagent(entry, results, timeZone);
    case 'retry':
      return renderNote('retry', 'text-held', retryText(entry), timeZone);
    case 'compaction':
      if (entry.error !== null) return renderNote('compaction', 'text-problem', compactionText(entry), timeZone);
      if (entry.summary === null) return renderNote('compaction', 'text-muted', compactionText(entry), timeZone);
      return renderRow(
        undefined,
        html`<details data-event="compaction"><summary class="${QUIET}">${compactionText(entry)}</summary><pre class="${TEXT} mt-1.5">${entry.summary}</pre></details>`,
        timeZone,
        html``,
      );
    case 'result':
      return renderRow(
        undefined,
        html`<span class="flex items-baseline gap-2.5">${renderStatusChip(entry.status)}${entry.error === null ? '' : html`<span class="min-w-0 wrap-anywhere">${entry.error}</span>`}</span>`,
        timeZone,
        html`data-message="result"`,
      );
    default:
      return '';
  }
};

const NEW_ACTIVITY_BUTTON = html`<button type="button" id="new-activity" hidden class="fixed bottom-6 left-1/2 z-10 -translate-x-1/2 cursor-pointer rounded-full border border-line-strong bg-raised px-4 py-1.5 font-semibold text-fg shadow-md">↓ New activity</button>`;

const FILTER = 'flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 whitespace-nowrap no-underline hover:brightness-110 lg:min-h-8';

const renderFilter = (path: string, { show, label, query, count, selected }: FilterChoice): Html =>
  html`<a href="/next${path}/transcript${query}" data-filter="${show}"${selected ? html` aria-current="page"` : ''} class="${FILTER} ${selected ? 'border-line-strong bg-raised font-bold text-fg' : 'border-line bg-surface text-muted'}">${label}<span class="tabular-nums" data-count>${count}</span></a>`;

export const nextTranscriptPage = (run: RunRecord, ticketTitle: TicketTitle | null, { rows, filters, emptyNote, results, prompt }: FullTranscript, show: TranscriptShow, display: NextDisplay): Html => {
  const path = `/runs/${encodeURIComponent(run.id)}`;
  const body = html`<div class="flex min-w-0 flex-col gap-4">
    <header class="min-w-0">
      <p class="m-0 mb-2 text-xs break-words"><a href="/next${path}" data-back-to-run class="${LINK}">&larr; ${ticketTitle?.title ?? run.worker}</a></p>
      <h1 class="m-0 flex flex-wrap items-baseline gap-3 text-xl font-extrabold tracking-tight">Transcript ${renderStatusChip(run.status)}</h1>
    </header>
    <div class="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start">
      <nav aria-label="Transcript filters" data-filters class="flex flex-wrap gap-2 lg:sticky lg:top-[calc(var(--spacing-strip)+1rem)] lg:w-44 lg:shrink-0 lg:flex-col">${filters.map((filter) => renderFilter(path, filter))}</nav>
      <div class="min-w-0 lg:flex-1">${rows.length === 0
      ? html`<p class="m-0 text-muted italic" data-empty>${emptyNote}</p>`
      : html`<ol class="m-0 min-w-0 list-none rounded-xl border border-line bg-surface p-0 py-1.5" data-transcript="${rows.length}">${rows.map(({ anchor, entry }) => html`<li id="${anchorId(anchor)}" data-event-anchor="${anchor}" class="min-w-0">${renderEntry(entry, prompt, results, display.timeZone)}</li>`)}</ol>`}</div>
    </div>
    ${isSettled(run) ? '' : NEW_ACTIVITY_BUTTON}
  </div>`;
  return nextLayout(`${run.worker} transcript`, 'workloads', `${path}/transcript${transcriptQuery(show)}`, display, body);
};
