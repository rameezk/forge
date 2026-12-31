import { html } from 'hono/html';
import { isGithubUrl, type Queue, type QueueEntry, type RunningWork, type UnblockedTicket } from '@forge/shared';
import type { HtmlEscapedString } from 'hono/utils/html';
import { renderUrgency } from './board.ts';
import { EMPTY, externalLink, INLINE_DISCLOSURE, layout, PAGE_TITLE, PILL, type Display } from './shared.ts';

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
      <p data-queue-node class="m-0 break-words text-[0.8125rem] leading-5">${ticket.repository === home ? '' : html`<span class="text-muted">${ticket.repository}</span> `}<span class="tabular-nums">${ticketLink(ticket.url, ticket.number)}</span> <span>${ticket.title}</span> <span class="text-muted">${alsoNeeded(ticket, home)}</span></p>
      ${ticket.unblocks.length === 0 ? '' : renderChain(ticket.unblocks, home, true)}
    </li>`,
  )}</ul>`;

const distinctTickets = (tickets: readonly UnblockedTicket[]): string[] =>
  tickets.flatMap(({ repository, number, unblocks }) => [`${repository}#${number}`, ...distinctTickets(unblocks)]);

const renderEntry = (position: number | 'Now', { kind, repository, number, url, title, urgency, reason, unblocks }: RunningWork & { reason?: string }) => {
  const heading = unblocks.length === 0 ? '' : `Unblocks ${new Set(distinctTickets(unblocks)).size}`;
  return html`<li id="queue-${kind}-${repository}-${number}" data-queue-entry class="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-x-3 px-3 py-3 sm:px-4 lg:grid-cols-[2.25rem_minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-x-5">
    <span data-queue-position class="text-right font-bold tabular-nums ${position === 'Now' ? 'text-accent-text' : 'text-muted'}">${position}</span>
    <div class="min-w-0">
      <p class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1"><span data-queue-kind class="${PILL} text-muted ring-1 ring-line ring-inset">${KIND_LABELS[kind]}</span><span class="min-w-0 break-words text-[0.85rem] text-muted">${repository}</span><span class="tabular-nums">${ticketLink(url, number)}</span></p>
      ${title === null ? '' : html`<p data-queue-title class="m-0 mt-1 break-words font-medium">${title}</p>`}
      ${renderUrgency(urgency, '')}
      ${reason === undefined ? '' : html`<p data-queue-reason class="m-0 mt-1 break-words text-[0.85rem] text-muted">${reason}</p>`}
      ${heading === '' ? '' : html`<details data-queue-fold class="mt-1 lg:hidden"><summary class="${INLINE_DISCLOSURE} flex min-h-11 font-semibold">${heading}</summary><div class="pl-4">${renderChain(unblocks, repository, false)}</div></details>`}
    </div>
    ${heading === '' ? '' : html`<div class="hidden min-w-0 lg:block"><p class="m-0 mb-1.5 text-xs text-muted">${heading}</p>${renderChain(unblocks, repository, false)}</div>`}
  </li>`;
};

const reviewLimitLine = html`<li data-queue-review-limit class="bg-warning-soft px-3 py-2 text-[0.8125rem] font-semibold text-warning sm:px-4">Review limit: tickets below wait until a pull request merges or closes</li>`;

export const queuePage = ({ running, entries, reviewLimitAfter }: Queue, display: Display): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const numbered = entries.map((entry, index) => renderEntry(index + 1, entry));
  if (reviewLimitAfter !== null) numbered.splice(reviewLimitAfter, 0, reviewLimitLine);
  const rows = [...running.map((work) => renderEntry('Now', work)), ...numbered];
  const body = html`<h1 class="${PAGE_TITLE}">Queue</h1>
    ${rows.length === 0 ? '' : html`<ol data-queue class="m-0 list-none divide-y divide-line rounded-lg border border-line bg-surface p-0">${rows}</ol>`}
    ${entries.length === 0 ? html`<p class="${EMPTY}${rows.length === 0 ? '' : ' mt-3'}">Nothing to start.</p>` : ''}`;
  return layout('Queue', 'queue', true, display, body);
};
