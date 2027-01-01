import { isGithubUrl, RETRIED_GRADING_FAILURES, type AutoMergeOutlook, type GradingFailure, type PullRequestRiskView, type RiskLevel, type SpecRef, type UrgencyLevel } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { CardUrgency } from '../../board.ts';
import type { BlockedRow, BlockedStanding, DoneRow, FailedRow, InReviewRow, OverviewList, RowSubject } from '../../overview-list.ts';
import { NOT_GRADED_TEXT } from '../../run-wording.ts';
import { crossIcon, personIcon, tickIcon } from './icons.ts';
import { shortTime, type ViewClock } from './short-time.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const BUTTON = 'inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-3.5 text-[13.5px] font-bold no-underline hover:brightness-110 lg:min-h-[30px] lg:text-[12.5px]';

const CHIP = 'inline-flex shrink-0 items-center rounded-full bg-raised px-2 py-0.5 text-xs font-semibold whitespace-nowrap';

const MUTED = 'text-xs text-muted';

const REFERENCE = 'rounded-sm text-xs font-semibold whitespace-nowrap tabular-nums text-fg no-underline hover:underline';

const percent = (fraction: number): string => `${Math.round(fraction * 100)}%`;

const linked = (url: string, content: string, attributes: Html | '', classes: string): Html =>
  isGithubUrl(url)
    ? html`<a href="${url}" target="_blank" rel="noopener noreferrer"${attributes} class="${classes}">${content}</a>`
    : html`<span${attributes} class="${classes}">${content}</span>`;

const renderNotGraded = (attribute: 'risk' | 'urgency', category: GradingFailure): Html => {
  const tone = category === 'setup' || category === 'bug' ? 'text-problem' : 'text-muted';
  const retrying = RETRIED_GRADING_FAILURES.includes(category) ? html`<span class="${MUTED} whitespace-nowrap">${category}, retrying</span>` : '';
  return html`<span data-${attribute}="${category}" class="${CHIP} ${tone}">${NOT_GRADED_TEXT[category]}</span>${retrying}`;
};

const RISK_TONE: Record<RiskLevel, string> = {
  trivial: 'text-landed',
  low: 'text-fg',
  moderate: 'text-held',
  high: 'text-problem',
};

const renderRisk = (risk: PullRequestRiskView): Html | '' => {
  if (risk.state === 'off') return '';
  if (risk.state === 'pending') return html`<span data-risk="grading" title="Risk grade pending for the current head commit" class="${CHIP} text-muted">grading</span>`;
  if (risk.state === 'not-graded') return renderNotGraded('risk', risk.category);
  const { level, confidence, uncertain, runnerUp } = risk;
  const title = `Risk ${level}, confidence ${percent(confidence)}${uncertain ? `, uncertain, possibly ${runnerUp}` : ''}`;
  return html`<span data-risk="${level}" title="${title}" class="${CHIP} tabular-nums ${RISK_TONE[level]}">${level} risk ${percent(confidence)}</span>${uncertain ? html`<span class="${MUTED} whitespace-nowrap">or ${runnerUp}</span>` : ''}`;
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

interface Turn {
  turn: string;
  label: string;
  tone: string;
}

const WORKING: Turn = { turn: 'working', label: 'forge is working on it', tone: 'text-forge' };

const OUTLOOK_TURNS: Record<AutoMergeOutlook, Turn | null> = {
  none: null,
  held: { turn: 'held', label: 'held from auto-merge', tone: 'text-held' },
  sampled: { turn: 'sampled', label: 'sampled for you', tone: 'text-person' },
  paused: { turn: 'paused', label: 'auto-merge paused', tone: 'text-person' },
  'will-auto-merge': { turn: 'will-auto-merge', label: 'forge will merge it', tone: 'text-forge' },
  undecided: WORKING,
};

const renderTurn = ({ autoMerge, working }: InReviewRow['pullRequest']): Html | '' => {
  const turn = working === null ? OUTLOOK_TURNS[autoMerge.outlook] : WORKING;
  return turn === null ? '' : html`<span data-turn="${turn.turn}" class="${CHIP} ${turn.tone}">${turn.label}</span>`;
};

const renderSpec = ({ number, title, url }: SpecRef): Html =>
  linked(url, `spec #${number}`, html` title="#${number} ${title}"`, `${MUTED} rounded-sm whitespace-nowrap no-underline hover:underline`);

const renderRow = ({ repository, number, title, url, spec }: RowSubject, reference: string, marks: Html, note: Html | '', action: Html | ''): Html =>
  html`<article data-row class="flex flex-col gap-x-4 gap-y-2.5 border-t border-line px-3.5 py-3 first:border-t-0 lg:flex-row lg:items-center lg:px-4">
    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      ${linked(url, title ?? reference, html` data-row-title`, 'rounded-sm text-sm font-semibold break-words text-fg no-underline hover:underline')}
      <div data-row-meta class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5"><span class="inline-flex shrink-0 items-center rounded-md border border-line-strong px-1.5 py-px text-xs font-semibold">${repository}</span> ${number === null ? '' : linked(url, `#${number}`, '', REFERENCE)} ${spec === null ? '' : renderSpec(spec)} ${marks}</div>
      ${note}
    </div>
    ${action}
  </article>`;

const renderReviewButton = ({ number, url }: InReviewRow['pullRequest']): Html =>
  html`<a href="${url}" target="_blank" rel="noopener noreferrer" data-review-button class="${BUTTON} bg-person text-bg">Review PR #${number}</a>`;

const renderInReviewRow = (row: InReviewRow): Html => {
  const { pullRequest, urgency, needsAPerson } = row;
  return renderRow(
    row,
    `PR #${pullRequest.number}`,
    html`${linked(pullRequest.url, `PR #${pullRequest.number}`, '', REFERENCE)} ${renderRisk(pullRequest.risk)} ${renderTurn(pullRequest)} ${renderUrgency(urgency)}`,
    '',
    needsAPerson && isGithubUrl(pullRequest.url) ? renderReviewButton(pullRequest) : '',
  );
};

const renderOpenRun = (runId: string): Html =>
  html`<a href="/next/runs/${encodeURIComponent(runId)}" data-open-run class="${BUTTON} border border-line-strong text-fg">Open run</a>`;

const renderFailedRow = (row: FailedRow): Html =>
  renderRow(
    row,
    `#${row.number}`,
    html`${renderUrgency(row.urgency)}`,
    html`<p data-failure-reason title="${row.reason}" class="m-0 line-clamp-3 text-xs break-words text-muted">${row.reason}</p>`,
    row.runId === null ? '' : renderOpenRun(row.runId),
  );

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
  renderRow(row, `#${row.number}`, html`${renderUrgency(row.urgency)} ${renderBlockers(row)} <span data-standing="${row.standing}" class="${CHIP} border border-line-strong bg-transparent">${STANDINGS[row.standing]}</span>`, '', '');

const renderMerged = ({ number, url, auto }: NonNullable<DoneRow['merged']>): Html =>
  html`<span data-merged="${auto ? 'auto' : 'person'}" class="${CHIP} text-landed">${auto ? 'auto-merged' : 'merged'}</span> ${linked(url, `PR #${number}`, '', REFERENCE)}`;

const renderDoneRow = (row: DoneRow, clock: ViewClock): Html =>
  renderRow(row, `#${row.number}`, html`${row.merged === null ? '' : renderMerged(row.merged)} <span data-closed class="${MUTED} ml-auto whitespace-nowrap tabular-nums">${shortTime(row.closedAt, clock, 'Closed')}</span>`, '', '');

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

const reviewSummary = (rows: readonly InReviewRow[]): string => {
  const person = rows.filter((row) => row.needsAPerson).length;
  const forge = rows.length - person;
  const parts = [person === 0 ? null : `${person} for you to review`, forge === 0 ? null : `${forge} with forge`];
  return `Pull requests open · ${parts.filter((part) => part !== null).join(', ')}`;
};

const renderCard = (attributes: Html, groups: (Html | '')[]): Html | '' =>
  groups.every((group) => group === '') ? '' : html`<section ${attributes} class="overflow-hidden rounded-xl border border-line bg-surface">${groups}</section>`;

export const renderList = ({ inReview, failed, blocked, done }: OverviewList, timeline: Html | '', clock: ViewClock): Html =>
  html`${renderCard(html`id="needs-you" aria-label="Needs you"`, [
    renderGroup({ id: 'in-review', name: 'In review', summary: reviewSummary(inReview), icon: personIcon('size-[13px]', 'A person acts here'), tone: 'text-person' }, inReview.map(renderInReviewRow)),
    renderGroup({ id: 'failed', name: 'Failed', summary: 'The run did not land. Retry it or fix the ticket.', icon: crossIcon('size-[13px]'), tone: 'text-problem' }, failed.map(renderFailedRow)),
  ])}
  ${timeline}
  ${renderCard(html`aria-label="Blocked and done"`, [
    renderGroup({ id: 'blocked', name: 'Blocked', summary: 'Waiting on open blockers', icon: '', tone: 'text-fg' }, blocked.map(renderBlockedRow)),
    renderGroup({ id: 'done', name: 'Done', summary: 'Closed in the last 7 days, newest first', icon: tickIcon('size-[13px]'), tone: 'text-landed' }, done.map((row) => renderDoneRow(row, clock))),
  ])}`;
