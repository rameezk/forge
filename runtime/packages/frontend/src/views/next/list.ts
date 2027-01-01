import { isGithubUrl, RETRIED_GRADING_FAILURES, type GradingFailure, type SpecRef, type UrgencyLevel } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { CardUrgency } from '../../board.ts';
import type { BlockedRow, BlockedStanding, DoneRow, OverviewList, RowSubject } from '../../overview-list.ts';
import { NOT_GRADED_TEXT } from '../../run-wording.ts';
import { tickIcon } from './icons.ts';
import { shortTime, type ViewClock } from './short-time.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const CHIP = 'inline-flex shrink-0 items-center rounded-full bg-raised px-2 py-0.5 text-xs font-semibold whitespace-nowrap';

const MUTED = 'text-xs text-muted';

const REFERENCE = 'rounded-sm text-xs font-semibold whitespace-nowrap tabular-nums text-fg no-underline hover:underline';

const linked = (url: string, content: string, attributes: Html | '', classes: string): Html =>
  isGithubUrl(url)
    ? html`<a href="${url}" target="_blank" rel="noopener noreferrer"${attributes} class="${classes}">${content}</a>`
    : html`<span${attributes} class="${classes}">${content}</span>`;

const percent = (fraction: number): string => `${Math.round(fraction * 100)}%`;

const renderNotGraded = (attribute: 'risk' | 'urgency', category: GradingFailure): Html => {
  const tone = category === 'setup' || category === 'bug' ? 'text-problem' : 'text-muted';
  const retrying = RETRIED_GRADING_FAILURES.includes(category) ? html`<span class="${MUTED} whitespace-nowrap">${category}, retrying</span>` : '';
  return html`<span data-${attribute}="${category}" class="${CHIP} ${tone}">${NOT_GRADED_TEXT[category]}</span>${retrying}`;
};

const URGENCY_TONE: Record<UrgencyLevel, string> = {
  critical: 'text-problem',
  high: 'text-held',
  normal: 'text-fg',
  low: 'text-muted',
};

const renderUrgency = (urgency: CardUrgency): Html | '' => {
  if (urgency === null) return '';
  if ('category' in urgency) return renderNotGraded('urgency', urgency.category);
  const { level, confidence, uncertain } = urgency;
  const title = `Urgency ${level}, confidence ${percent(confidence)}${uncertain ? ', uncertain, ordered as normal' : ''}`;
  return html`<span data-urgency="${level}" title="${title}" class="${CHIP} ${URGENCY_TONE[level]}">${level}${uncertain ? ', uncertain' : ''}</span>`;
};

const renderSpec = ({ number, title, url }: SpecRef): Html =>
  linked(url, `spec #${number}`, html` title="#${number} ${title}"`, `${MUTED} rounded-sm whitespace-nowrap no-underline hover:underline`);

const renderRow = ({ repository, number, title, url, spec, urgency }: RowSubject, marks: Html): Html =>
  html`<article data-row class="flex flex-col gap-x-4 gap-y-2.5 border-t border-line px-3.5 py-3 first:border-t-0 lg:flex-row lg:items-center lg:px-4">
    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      ${linked(url, title, html` data-row-title`, 'rounded-sm text-sm font-semibold break-words text-fg no-underline hover:underline')}
      <div data-row-meta class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5"><span class="inline-flex shrink-0 items-center rounded-md border border-line-strong px-1.5 py-px text-xs font-semibold">${repository}</span> ${linked(url, `#${number}`, '', REFERENCE)} ${spec === null ? '' : renderSpec(spec)} ${renderUrgency(urgency)} ${marks}</div>
    </div>
  </article>`;

const STANDINGS: Record<BlockedStanding, string> = {
  queued: 'queued',
  'ready-for-human': 'ready for human',
  'not-handed-off': 'not handed off',
};

const renderBlockers = ({ blockers, unreadableBlockers }: BlockedRow): Html => {
  const named = blockers.map(({ name, url }, index) => html`${index === 0 ? '' : ', '}${linked(url, name, '', 'rounded-sm font-semibold text-fg no-underline hover:underline')}`);
  const unreadable = unreadableBlockers === 0 ? '' : `${unreadableBlockers} ${unreadableBlockers === 1 ? 'ticket' : 'tickets'} forge can't read`;
  const joint = named.length > 0 && unreadable !== '' ? ' and ' : '';
  return html`<span data-blockers class="${MUTED} min-w-0 break-words">blocked${named.length > 0 || unreadable !== '' ? ' by ' : ''}${named}${joint}${unreadable}</span>`;
};

const renderBlockedRow = (row: BlockedRow): Html =>
  renderRow(row, html`${renderBlockers(row)} <span data-standing="${row.standing}" class="${CHIP} border border-line-strong bg-transparent">${STANDINGS[row.standing]}</span>`);

const renderMerged = ({ number, url, auto }: NonNullable<DoneRow['merged']>): Html =>
  html`<span data-merged="${auto ? 'auto' : 'person'}" class="${CHIP} text-landed">${auto ? 'auto-merged' : 'merged'}</span> ${linked(url, `PR #${number}`, '', REFERENCE)}`;

const renderDoneRow = (row: DoneRow, clock: ViewClock): Html =>
  renderRow(row, html`${row.merged === null ? '' : renderMerged(row.merged)} <span data-closed class="${MUTED} ml-auto whitespace-nowrap tabular-nums">${shortTime(row.closedAt, clock, 'Closed')}</span>`);

interface Group {
  id: string;
  name: string;
  summary: string;
  icon: Html | '';
  tone: string;
}

const SHOWN_ROWS = 6;

const renderFold = (name: string, rows: Html[]): Html | '' => {
  const folded = rows.length - SHOWN_ROWS;
  return folded <= 0
    ? ''
    : html`<details class="group border-t border-line">
      <summary class="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 text-[13px] font-bold hover:bg-raised lg:min-h-0 lg:px-4 lg:text-[12.5px] [&::-webkit-details-marker]:hidden"><svg aria-hidden="true" viewBox="0 0 9 9" class="size-[9px] shrink-0 fill-current text-muted group-open:rotate-90"><path d="M2 1l5 3.5L2 8z" /></svg><span class="group-open:hidden">Show all ${rows.length}</span> <span class="hidden group-open:inline">Show fewer</span> <span class="font-normal text-muted group-open:hidden">${folded} more in ${name}</span></summary>
      <div class="border-t border-line">${rows.slice(SHOWN_ROWS)}</div>
    </details>`;
};

const renderGroup = ({ id, name, summary, icon, tone }: Group, rows: Html[]): Html | '' =>
  rows.length === 0
    ? ''
    : html`<section id="${id}" data-group aria-label="${name}" class="border-t border-line first:border-t-0">
      <header class="flex flex-wrap items-center gap-x-2.5 gap-y-1 bg-raised px-3.5 py-2 lg:px-4">${icon === '' ? '' : html`<span class="inline-flex ${tone}">${icon}</span>`} <h2 class="m-0 text-sm font-bold ${tone}">${name}</h2> <span class="text-sm font-bold tabular-nums">${rows.length}</span> <span class="hidden text-xs text-muted lg:inline">${summary}</span></header>
      ${rows.slice(0, SHOWN_ROWS)}
      ${renderFold(name, rows)}
    </section>`;

export const renderList = ({ blocked, done }: OverviewList, clock: ViewClock): Html | '' =>
  blocked.length === 0 && done.length === 0
    ? ''
    : html`<section aria-label="Tickets" class="overflow-hidden rounded-xl border border-line bg-surface">
      ${renderGroup({ id: 'blocked', name: 'Blocked', summary: 'Waiting on open blockers', icon: '', tone: 'text-fg' }, blocked.map(renderBlockedRow))}
      ${renderGroup({ id: 'done', name: 'Done', summary: 'Closed in the last 7 days, newest first', icon: tickIcon('size-[13px]'), tone: 'text-landed' }, done.map((row) => renderDoneRow(row, clock)))}
    </section>`;
