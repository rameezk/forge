import type { HarnessEvent, MessageEvent, RunRecord, TicketTitle, ToolCallEvent, ToolResultEvent } from '@forge/shared';
import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { NextDisplay } from '../../display.ts';
import { firstLine } from '../../format.ts';
import { renderMarkdown } from '../../markdown.ts';
import { isSettled } from '../../run-page.ts';
import { STATUS_TITLE } from '../../run-wording.ts';
import { anchorId, anchorOf, argumentSummary, compactionText, isThinkingOnly, listedEntries, prettyArguments, retryText, type ToolResults, type TranscriptEntry } from '../../transcript-entries.ts';
import { nextLayout } from './layout.ts';
import { CHIP, STATUS_TEXT } from './status.ts';
import { renderTimeCell, renderToolHead, ROW_GRID, TOOL_BOX, TOOL_LINE, toolTone } from './transcript-rows.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const MARKER = "cursor-pointer list-none [&::-webkit-details-marker]:hidden before:inline-block before:w-3 before:shrink-0 before:text-center before:text-[0.65rem] before:text-muted before:content-['▶'] [[open]>&]:before:rotate-90";

const QUIET = `flex items-center gap-1.5 rounded-sm text-xs text-muted hover:text-fg ${MARKER}`;

const TEXT = 'm-0 whitespace-pre-wrap wrap-anywhere';

const CODE = `${TEXT} rounded-md bg-bg px-3 py-2.5 text-[12.5px] leading-relaxed`;

const LABEL = 'text-xs text-muted';

const statusChip = (status: RunRecord['status']): Html =>
  html`<span class="${CHIP} ${STATUS_TEXT[status]}" data-status="${status}" title="${STATUS_TITLE[status]}">${status}</span>`;

const renderRow = (timestamp: string | undefined, body: Html, timeZone: string, attributes: Html): Html =>
  html`<div ${attributes} class="${ROW_GRID}">${renderTimeCell(timestamp, timeZone)}<div class="min-w-0 leading-5">${body}</div></div>`;

const renderThinking = (summary: Html, thinking: string, group: string): Html =>
  html`<details class="${group}" data-thinking>
    <summary class="${QUIET}">${summary}</summary>
    <pre class="${TEXT} mt-1.5 border-l-2 border-line pl-3 text-muted">${thinking}</pre>
  </details>`;

const renderThinkingPreview = (thinking: string): Html =>
  renderThinking(html`<span class="min-w-0 truncate italic group-open/thinking:hidden" data-thinking-first-line>${firstLine(thinking)}</span><span class="hidden font-semibold group-open/thinking:inline">Thinking</span>`, thinking, 'group/thinking');

const renderMessageBody = (event: MessageEvent): Html | '' => {
  if (isThinkingOnly(event)) return renderThinkingPreview(event.thinking);
  if (event.text === '' && event.error !== undefined) return '';
  return html`<div class="prose prose-sm max-w-none wrap-anywhere text-[length:inherit] prose-run prose-pre:overflow-x-auto prose-pre:text-[12.5px] prose-code:text-[12.5px] prose-p:max-w-[110ch] prose-ul:max-w-[110ch] prose-ol:max-w-[110ch] prose-blockquote:max-w-[110ch] prose-headings:max-w-[110ch] prose-code:before:content-none prose-code:after:content-none" data-markdown>${raw(renderMarkdown(event.text))}</div>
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

const renderEntry = (entry: TranscriptEntry, prompt: MessageEvent | undefined, results: ToolResults, timeZone: string): Html | '' => {
  switch (entry.type) {
    case 'message':
      return renderMessage(entry === prompt ? 'prompt' : entry.role, entry, timeZone);
    case 'tool_call':
      return renderTool(entry, results.get(entry));
    case 'subagent':
      return entry.call === undefined
        ? renderNote('subagent', 'text-muted', `Subagent ${entry.scope}`, timeZone)
        : renderTool(entry.call, results.get(entry.call));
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
        html`<span class="flex items-baseline gap-2.5">${statusChip(entry.status)}${entry.error === null ? '' : html`<span class="min-w-0 wrap-anywhere">${entry.error}</span>`}</span>`,
        timeZone,
        html`data-message="result"`,
      );
    default:
      return '';
  }
};

const NEW_ACTIVITY_BUTTON = html`<button type="button" id="new-activity" hidden class="fixed bottom-6 left-1/2 z-10 -translate-x-1/2 cursor-pointer rounded-full border border-line-strong bg-raised px-4 py-1.5 font-semibold text-fg shadow-md">↓ New activity</button>`;

export const nextTranscriptPage = (run: RunRecord, ticketTitle: TicketTitle | null, events: HarnessEvent[], display: NextDisplay): Html => {
  const { entries, positions, results, prompt } = listedEntries(events);
  const path = `/runs/${encodeURIComponent(run.id)}`;
  const body = html`<div class="flex min-w-0 flex-col gap-4">
    <header class="min-w-0">
      <p class="m-0 mb-2 text-xs break-words"><a href="/next${path}" data-back-to-run class="rounded-sm text-fg underline decoration-line-strong underline-offset-3 hover:decoration-fg">&larr; ${ticketTitle?.title ?? run.worker}</a></p>
      <h1 class="m-0 flex flex-wrap items-baseline gap-3 text-xl font-extrabold tracking-tight">Transcript ${statusChip(run.status)}</h1>
    </header>
    ${entries.length === 0
      ? html`<p class="m-0 text-muted italic" data-empty>${events.length === 0 ? 'No transcript captured.' : 'No events recorded.'}</p>`
      : html`<ol class="m-0 min-w-0 list-none rounded-xl border border-line bg-surface p-0 py-1.5" data-transcript="${entries.length}">${entries.map((entry) => {
          const anchor = anchorOf(entry, positions);
          return html`<li id="${anchorId(anchor)}" data-event-anchor="${anchor}" class="min-w-0">${renderEntry(entry, prompt, results, display.timeZone)}</li>`;
        })}</ol>`}
    ${isSettled(run) ? '' : NEW_ACTIVITY_BUTTON}
  </div>`;
  return nextLayout(`${run.worker} transcript`, 'workloads', `${path}/transcript`, display, body);
};
