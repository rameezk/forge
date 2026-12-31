import { html } from 'hono/html';
import { isGithubUrl, type Queue, type QueueEntry, type QueueHold, type RunningWork, type Unblocked, type UnblockedTicket } from '@forge/shared';
import type { HtmlEscapedString } from 'hono/utils/html';
import { renderUrgency } from './board.ts';
import { EMPTY, externalLink, INLINE_DISCLOSURE, layout, PAGE_TITLE, PILL, SECTION_TITLE, type Display } from './shared.ts';

const KIND_LABELS: Record<QueueEntry['kind'], string> = {
  dispatch: 'dispatch',
  revision: 'revision',
  'conflict-resolution': 'conflict resolution',
};

const ticketLink = (url: string, number: number) => (isGithubUrl(url) ? externalLink(url, `#${number}`) : `#${number}`);

const alsoNeeded = ({ repository, alsoNeeds, unreadableBlockers }: UnblockedTicket, home: string): string => {
  const named = alsoNeeds.map((other) => `${other.repository === home && repository === home ? '' : other.repository}#${other.number}`).join(', ');
  const unreadable = unreadableBlockers === 0 ? '' : `${unreadableBlockers} ${unreadableBlockers === 1 ? 'ticket' : 'tickets'} forge cannot read`;
  const needs = [named, unreadable].filter((part) => part !== '').join(' and ');
  return needs === '' ? '' : `also needs ${needs}`;
};

const renderChain = (tickets: readonly UnblockedTicket[], home: string, nested: boolean): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<ul data-queue-chain class="flex min-w-0 list-none flex-col gap-2 p-0 ${nested ? 'mt-2 mb-0 ml-1.5 border-l border-line pl-3' : 'm-0'}">${tickets.map(
    (ticket) => html`<li class="min-w-0">
      <p data-queue-node class="m-0 break-words text-[0.8125rem] leading-5">${ticket.repository === home ? '' : html`<span class="text-muted">${ticket.repository}</span> `}<span class="tabular-nums">${ticketLink(ticket.url, ticket.number)}</span> <span>${ticket.title}</span> <span class="text-muted">${[alsoNeeded(ticket, home), ticket.shownAbove ? '(what it unblocks is listed above)' : ''].filter((note) => note !== '').join(' ')}</span></p>
      ${ticket.unblocks.length === 0 ? '' : renderChain(ticket.unblocks, home, true)}
    </li>`,
  )}</ul>`;

const holdLine = (hold: QueueHold): string => {
  switch (hold.reason) {
    case 'poll-failed':
      return "Its repository's last poll failed";
    case 'no-ticket-worker':
      return 'Its repository has no worker for tickets';
    case 'branch-rules':
      return `Its repository's default branch rules ${hold.failures === null ? 'have not been checked yet' : 'are not passing'}`;
  }
};

const renderEntry = (
  position: number | 'Now' | null,
  { kind, repository, number, url, title, urgency, reason, unblocks = [], unblockedCount = 0 }: RunningWork & Partial<Unblocked> & { reason?: string },
  holds: readonly QueueHold[] = [],
) => {
  const heading = unblockedCount === 0 ? '' : `Unblocks ${unblockedCount}`;
  const columns = position === null ? 'grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]' : 'grid-cols-[2.25rem_minmax(0,1fr)] lg:grid-cols-[2.25rem_minmax(0,1.1fr)_minmax(0,1fr)]';
  return html`<li id="queue-${kind}-${repository}-${number}" data-queue-entry class="grid ${columns} items-start gap-x-3 px-3 py-3 sm:px-4 lg:gap-x-5">
    ${position === null ? '' : html`<span data-queue-position class="text-right font-bold tabular-nums ${position === 'Now' ? 'text-accent-text' : 'text-muted'}">${position}</span>`}
    <div class="min-w-0">
      <p class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1"><span data-queue-kind class="${PILL} text-muted ring-1 ring-line ring-inset">${KIND_LABELS[kind]}</span><span class="min-w-0 break-words text-[0.85rem] text-muted">${repository}</span><span class="tabular-nums">${ticketLink(url, number)}</span></p>
      ${title === null ? '' : html`<p data-queue-title class="m-0 mt-1 break-words font-medium">${title}</p>`}
      ${renderUrgency(urgency, '')}
      ${reason === undefined ? '' : html`<p data-queue-reason class="m-0 mt-1 break-words text-[0.85rem] text-muted">${reason}</p>`}
      ${holds.map((hold) => html`<p data-queue-hold class="m-0 mt-1 break-words text-[0.8125rem] text-warning">${holdLine(hold)}</p>`)}
      ${heading === '' ? '' : html`<details data-queue-fold class="mt-1 lg:hidden"><summary class="${INLINE_DISCLOSURE} flex min-h-11 font-semibold">${heading}</summary><div class="pl-4">${renderChain(unblocks, repository, false)}</div></details>`}
    </div>
    ${heading === '' ? '' : html`<div class="hidden min-w-0 lg:block"><p class="m-0 mb-1.5 text-xs text-muted">${heading}</p>${renderChain(unblocks, repository, false)}</div>`}
  </li>`;
};

const reviewLimitLine = html`<li data-queue-review-limit class="bg-warning-soft px-3 py-2 text-[0.8125rem] font-semibold text-warning sm:px-4">Review limit: tickets below wait until a pull request merges or closes</li>`;

const LIST = 'm-0 list-none divide-y divide-line rounded-lg border border-line bg-surface p-0';

const renderHeld = (held: Queue['held']) => html`<section data-queue-held class="mt-6">
  <div class="mb-2"><h2 class="${SECTION_TITLE}">Held</h2></div>
  <ul class="${LIST}">${held.map((entry) => renderEntry(null, entry, entry.holds))}</ul>
</section>`;

export const queuePage = ({ running, entries, reviewLimitAfter, held }: Queue, display: Display): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const numbered = entries.map((entry, index) => renderEntry(index + 1, entry));
  if (reviewLimitAfter !== null) numbered.splice(reviewLimitAfter, 0, reviewLimitLine);
  const rows = [...running.map((work) => renderEntry('Now', work)), ...numbered];
  const body = html`<h1 class="${PAGE_TITLE}">Queue</h1>
    ${rows.length === 0 ? '' : html`<ol data-queue class="${LIST}">${rows}</ol>`}
    ${entries.length === 0 ? html`<p class="${EMPTY}${rows.length === 0 ? '' : ' mt-3'}">Nothing to start.</p>` : ''}
    ${held.length === 0 ? '' : renderHeld(held)}`;
  return layout('Queue', 'queue', true, display, body);
};
