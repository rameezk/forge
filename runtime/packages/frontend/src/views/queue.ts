import { html } from 'hono/html';
import { BLOCKER_STATES, isGithubUrl, type BlockerState, type Queue, type QueueBlocker, type QueueEntry, type QueueHold, type RunningWork, type Unblocked, type UnblockedTicket } from '@forge/shared';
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

const renderRow = (
  id: string,
  position: number | 'Now' | null,
  content: unknown,
  { unblocks, unblockedCount }: Unblocked,
  home: string,
) => {
  const heading = unblockedCount === 0 ? '' : `Unblocks ${unblockedCount}`;
  return html`<li id="${id}" data-queue-entry class="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-x-3 px-3 py-3 sm:px-4 lg:grid-cols-[2.25rem_minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-x-5">
    ${position === null ? '' : html`<span data-queue-position class="text-right font-bold tabular-nums ${position === 'Now' ? 'text-accent-text' : 'text-muted'}">${position}</span>`}
    <div class="min-w-0${position === null ? ' col-span-2' : ''}">
      ${content}
      ${heading === '' ? '' : html`<details data-queue-fold class="mt-1 lg:hidden"><summary class="${INLINE_DISCLOSURE} flex min-h-11 font-semibold">${heading}</summary><div class="pl-4">${renderChain(unblocks, home, false)}</div></details>`}
    </div>
    ${heading === '' ? '' : html`<div class="hidden min-w-0 lg:block"><p class="m-0 mb-1.5 text-xs text-muted">${heading}</p>${renderChain(unblocks, home, false)}</div>`}
  </li>`;
};

const renderRepository = (repository: string) => html`<span class="min-w-0 break-words text-[0.85rem] text-muted">${repository}</span>`;

const renderTitle = (title: string | null) => (title === null ? '' : html`<p data-queue-title class="m-0 mt-1 break-words font-medium">${title}</p>`);

const renderEntry = (
  position: number | 'Now' | null,
  entry: RunningWork & Unblocked & { reason?: string },
  holds: readonly QueueHold[] = [],
) => {
  const { kind, repository, number, url, title, urgency, reason } = entry;
  const content = html`<p class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1"><span data-queue-kind class="${PILL} text-muted ring-1 ring-line ring-inset">${KIND_LABELS[kind]}</span>${renderRepository(repository)}<span class="tabular-nums">${ticketLink(url, number)}</span></p>
      ${renderTitle(title)}
      ${renderUrgency(urgency, '')}
      ${reason === undefined ? '' : html`<p data-queue-reason class="m-0 mt-1 break-words text-[0.85rem] text-muted">${reason}</p>`}
      ${holds.map((hold) => html`<p data-queue-hold class="m-0 mt-1 break-words text-[0.8125rem] text-warning">${holdLine(hold)}</p>`)}`;
  return renderRow(`queue-${kind}-${repository}-${number}`, position, content, entry, repository);
};

const BLOCKER_GROUPS: Record<BlockerState, string> = {
  'in-review': 'In review',
  failed: 'Failed',
  person: 'Waiting on a person',
  'not-handed-off': 'Not handed off',
  outside: 'Outside forge',
};

const renderBlocker = (blocker: QueueBlocker) => {
  const clears = html`<p data-queue-clears class="m-0 mt-1 break-words text-[0.85rem] text-muted">${blocker.clears}</p>`;
  const named = (name: unknown) => html`<p data-queue-blocker class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1">${name}</p>`;
  if (blocker.ticket === null) {
    const { unreadable, waiting } = blocker;
    const content = html`${named(html`<span class="font-medium">${unreadable} ${unreadable === 1 ? 'ticket' : 'tickets'} forge cannot read</span>`)}${clears}`;
    return renderRow(`queue-unreadable-${waiting.repository}-${waiting.number}`, null, content, blocker, '');
  }
  const { repository, number, url, title } = blocker.ticket;
  const content = html`${named(html`${renderRepository(repository)}<span class="tabular-nums">${ticketLink(url, number)}</span>`)}
      ${renderTitle(title)}${clears}`;
  return renderRow(`queue-blocker-${repository}-${number}`, null, content, blocker, repository);
};

const renderBlockers = (blockers: readonly QueueBlocker[]) =>
  BLOCKER_STATES.map((state) => {
    const rows = blockers.filter((blocker) => blocker.state === state);
    return rows.length === 0 ? '' : renderGroup(BLOCKER_GROUPS[state], html`data-queue-blockers="${state}"`, rows.map(renderBlocker));
  });

const HOLD_MARK = 'bg-warning-soft first:rounded-t-[7px] px-3 py-2 text-[0.8125rem] font-semibold text-warning sm:px-4';

const reviewLimitLine = html`<li data-queue-review-limit class="${HOLD_MARK}">Review limit: tickets below wait until a pull request merges or closes</li>`;

const lowDiskLine = html`<li data-queue-low-disk class="${HOLD_MARK}">New work is held because the disk is low</li>`;

const LIST = 'm-0 list-none divide-y divide-line rounded-lg border border-line bg-surface p-0';

const renderGroup = (title: string, marker: unknown, rows: unknown) => html`<section ${marker} class="mt-6">
  <div class="mb-2"><h2 class="${SECTION_TITLE}">${title}</h2></div>
  <ul class="${LIST}">${rows}</ul>
</section>`;

export const queuePage = ({ newWorkHeld, running, entries, reviewLimitAfter, held, blockers }: Queue, display: Display): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const numbered = entries.map((entry, index) => renderEntry(index + 1, entry));
  if (reviewLimitAfter !== null) numbered.splice(reviewLimitAfter, 0, reviewLimitLine);
  const holding = newWorkHeld !== null && entries.length > 0 ? [lowDiskLine] : [];
  const rows = [...running.map((work) => renderEntry('Now', work)), ...holding, ...numbered];
  const body = html`<h1 class="${PAGE_TITLE}">Queue</h1>
    ${rows.length === 0 ? '' : html`<ol data-queue class="${LIST}">${rows}</ol>`}
    ${entries.length === 0 ? html`<p class="${EMPTY}${rows.length === 0 ? '' : ' mt-3'}">Nothing to start.</p>` : ''}
    ${held.length === 0 ? '' : renderGroup('Held', 'data-queue-held', held.map((entry) => renderEntry(null, entry, entry.holds)))}
    ${renderBlockers(blockers)}`;
  return layout('Queue', 'queue', true, display, body);
};
