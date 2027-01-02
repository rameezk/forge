import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatTime } from '../../format.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export const ROW_GRID = 'grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-0.5 px-3.5 py-2.5 lg:grid-cols-[4.125rem_minmax(0,1fr)] lg:px-4';

export const TOOL_BOX = 'mx-3.5 my-[3px] min-w-0 rounded-lg lg:mx-4';

export const TOOL_LINE = 'flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg px-[11px] py-1.5 hover:brightness-115 lg:min-h-8';

export const toolTone = (failed: boolean): string => (failed ? 'bg-problem-soft' : 'bg-raised');

export const renderTimeCell = (timestamp: string | undefined, timeZone: string): Html =>
  html`<span class="text-xs/5 whitespace-nowrap text-muted tabular-nums max-lg:empty:hidden">${timestamp === undefined ? '' : html`<time datetime="${timestamp}" title="${timestamp}">${formatTime(timestamp, timeZone)}</time>`}</span>`;

export const errorChip = (failed: boolean): Html | '' =>
  failed ? html`<span class="inline-flex shrink-0 items-center rounded-full bg-surface px-2 text-[11.5px]/[19px] font-semibold text-problem" data-badge="error">error</span>` : '';

export const renderToolHead = (name: string, argument: string, failed: boolean): Html =>
  html`<span class="font-bold whitespace-nowrap ${failed ? 'text-problem' : ''}">${name}</span>
    <code class="min-w-0 flex-auto truncate text-[12.5px] ${failed ? 'text-problem' : 'text-muted'}" data-tool-argument>${argument}</code>
    ${errorChip(failed)}`;
