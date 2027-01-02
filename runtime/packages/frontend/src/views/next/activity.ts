import type { RunRecord } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { capitalised, formatTime } from '../../format.ts';
import type { RecentActivity } from '../../run-page.ts';
import type { WidgetRow } from '../transcript.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const PHONE_LIMIT = 5;

const CLAMPED_LENGTH = 2000;

const cut = (text: string): string => text.slice(0, CLAMPED_LENGTH);

const NAMED_BY_SUMMARY = new Set(['retry', 'compaction']);

const ROW_LINK = 'text-fg no-underline focus-visible:-outline-offset-2';
const CLAMPED = 'line-clamp-3 min-w-0 leading-5 wrap-anywhere';
const HEAD_LINK = 'rounded-sm text-[12.5px] font-semibold whitespace-nowrap underline decoration-line-strong underline-offset-3 hover:decoration-fg';

const transcriptPath = (run: RunRecord): string => `/runs/${encodeURIComponent(run.id)}/transcript`;

const errorChip = (failed: boolean): Html | '' =>
  failed ? html`<span class="inline-flex shrink-0 items-center rounded-full bg-surface px-2 text-[11.5px]/[19px] font-semibold text-problem" data-badge="error">error</span>` : '';

const renderTool = (href: string, { name, argument: whole }: NonNullable<WidgetRow['tool']>, failed: boolean): Html => {
  const argument = cut(whole);
  return html`<a href="${href}" title="${name} ${argument}" class="${ROW_LINK} mx-3.5 my-[3px] flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg px-[11px] py-1.5 hover:brightness-115 lg:mx-4 lg:min-h-8 ${failed ? 'bg-problem-soft' : 'bg-raised'}">
    <span class="font-bold whitespace-nowrap ${failed ? 'text-problem' : ''}">${name}</span>
    <code class="min-w-0 flex-auto truncate text-[12.5px] ${failed ? 'text-problem' : 'text-muted'}" data-activity-argument>${argument}</code>
    ${errorChip(failed)}
  </a>`;
};

const renderSubagent = (href: string, { summary, narration, failed }: WidgetRow): Html => {
  const task = cut(summary);
  return html`<a href="${href}" class="${ROW_LINK} flex flex-col gap-1.5 px-3.5 py-2.5 hover:bg-raised lg:px-4">
    <span class="flex min-w-0 items-center gap-2">
      <span class="inline-flex shrink-0 items-center rounded-full bg-raised px-2 py-0.5 text-xs font-semibold text-forge">subagent</span>
      <span class="min-w-0 truncate text-muted" title="${task}" data-activity-task>${task}</span>
      ${errorChip(failed)}
    </span>
    ${narration === undefined ? '' : html`<span class="${CLAMPED}" data-activity-text>${cut(narration)}</span>`}
  </a>`;
};

const renderSaid = (href: string, { kind, summary, text = summary, timestamp, failed }: WidgetRow, timeZone: string): Html => {
  const label = NAMED_BY_SUMMARY.has(kind) || (kind === 'assistant' && text !== '') ? '' : capitalised(kind);
  const quiet = kind === 'thinking' || kind === 'prompt';
  return html`<a href="${href}" class="${ROW_LINK} grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-0.5 px-3.5 py-2.5 hover:bg-raised lg:grid-cols-[4.125rem_minmax(0,1fr)] lg:px-4">
    <span class="text-xs/5 whitespace-nowrap text-muted tabular-nums max-lg:empty:hidden">${timestamp === undefined ? '' : html`<time datetime="${timestamp}" title="${timestamp}">${formatTime(timestamp, timeZone)}</time>`}</span>
    <span class="${CLAMPED} ${quiet ? 'text-muted' : ''}" data-activity-text>${label === '' ? '' : html`<strong>${label} </strong>`}${cut(text)}</span>
    ${failed ? html`<span class="justify-self-start lg:col-start-2">${errorChip(failed)}</span>` : ''}
  </a>`;
};

const renderRow = (run: RunRecord, row: WidgetRow, index: number, timeZone: string): Html => {
  const href = `${transcriptPath(run)}#event-${row.anchor}`;
  const link = row.tool !== undefined
    ? renderTool(href, row.tool, row.failed)
    : row.kind === 'subagent'
      ? renderSubagent(href, row)
      : renderSaid(href, row, timeZone);
  return html`<li id="activity-event-${row.anchor}" data-activity-row data-kind="${row.kind}" class="${index < PHONE_LIMIT ? '' : 'max-lg:hidden'}">${link}</li>`;
};

export const renderRecentActivity = (run: RunRecord, { rows, failed }: RecentActivity, timeZone: string, besideSide: boolean, besideTrace: boolean): Html =>
  html`<section data-activity aria-label="Recent activity" class="flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface lg:row-start-5 lg:contain-size ${besideSide ? 'lg:col-start-2' : 'lg:col-span-2'} min-[150rem]:col-span-1 ${besideTrace ? 'min-[150rem]:col-start-3' : 'min-[150rem]:col-start-2'} min-[150rem]:row-start-2 min-[150rem]:row-end-[-1]">
    <header class="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line px-3.5 py-2.5 lg:px-4">
      <h2 class="m-0 text-sm font-extrabold">Recent activity</h2>
      <span class="text-xs text-muted">newest first</span>
      <span class="ml-auto flex gap-3.5">
        ${failed ? html`<a href="${transcriptPath(run)}?show=errors" data-activity-first-error class="${HEAD_LINK} text-problem">First error</a>` : ''}
        ${rows.length === 0 ? '' : html`<a href="${transcriptPath(run)}" data-activity-open class="${HEAD_LINK} text-fg max-lg:hidden">Open full transcript</a>`}
      </span>
    </header>
    ${rows.length === 0
      ? html`<p class="m-0 px-3.5 py-3 text-muted italic lg:px-4">No transcript captured.</p>`
      : html`<ol class="m-0 list-none p-0 pt-1.5 pb-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto" data-activity-rows>${rows.map((row, index) => renderRow(run, row, index, timeZone))}</ol>
        <p class="m-0 border-t border-line px-3.5 lg:hidden"><a href="${transcriptPath(run)}" data-activity-open class="${HEAD_LINK} flex min-h-11 items-center text-fg">Open full transcript</a></p>`}
  </section>`;
