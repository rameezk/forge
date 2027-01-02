import { html } from 'hono/html';
import type { RunRecord, TicketTitle } from '@forge/shared';
import type { HtmlEscapedString } from 'hono/utils/html';
import { isSettled } from '../run-page.ts';
import { EMPTY, LINK, NEW_ACTIVITY_BUTTON, PAGE_TITLE, STACK, layout, renderStatus, type Display, type Rendered } from './shared.ts';
import { transcriptQuery, type FilterChoice, type FullTranscript, type TranscriptShow } from '../full-transcript.ts';
import { transcriptItems } from './transcript.ts';

const CHIP = 'flex shrink-0 items-baseline justify-between gap-3 rounded-md border px-3 py-1.5 text-[0.9rem] no-underline';

const hrefOf = (run: RunRecord, query: string): string => `/runs/${encodeURIComponent(run.id)}/transcript${query}`;

const renderFilter = (run: RunRecord, { show, label, query, count, selected }: FilterChoice): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<a href="${hrefOf(run, query)}" data-filter="${show}"${selected ? html` aria-current="page"` : ''} class="${CHIP} ${selected ? 'border-accent bg-raised font-semibold text-fg' : 'border-line text-muted hover:text-fg'}">${label}<span class="tabular-nums" data-count>${count}</span></a>`;

export const renderFullTranscript = (
  run: RunRecord,
  ticketTitle: TicketTitle | null,
  transcript: FullTranscript,
  show: TranscriptShow,
  display: Display,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const live = !isSettled(run);
  const shown = transcriptItems(transcript, display.timeZone);
  const listed: Rendered =
    shown.length === 0
      ? html`<p class="${EMPTY}" data-empty>${transcript.emptyNote}</p>`
      : html`<div class="${STACK}" data-transcript="${shown.length}">${shown}</div>`;
  const body = html`<p class="m-0 mb-4 text-[0.9rem] break-words"><a href="/runs/${encodeURIComponent(run.id)}" data-back-to-run class="${LINK}">&larr; ${ticketTitle?.title ?? run.worker}</a></p>
    <h1 class="${PAGE_TITLE} flex flex-wrap items-baseline gap-3 break-words">Transcript ${renderStatus(run.status)}</h1>
    <div class="flex flex-col gap-4 md:flex-row md:items-start md:gap-8">
      <nav aria-label="Transcript filters" data-filters class="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:sticky md:top-4 md:mx-0 md:w-52 md:shrink-0 md:flex-col md:overflow-visible md:px-0 md:pb-0">
        ${transcript.filters.map((filter) => renderFilter(run, filter))}
      </nav>
      <div class="min-w-0 flex-1">${listed}</div>
    </div>
    ${live ? NEW_ACTIVITY_BUTTON : ''}`;
  return layout(`${run.worker} transcript`, null, live, display, body, 'scroll', `/next${hrefOf(run, transcriptQuery(show))}`);
};
