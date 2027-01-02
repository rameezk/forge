import { isGithubUrl, QUEUE_PATH, type Queue, type QueueStanding, type UrgencySource } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { OverviewFind } from '../../overview-find.ts';
import { holdSentences } from '../../queue-wording.ts';
import { KIND_LABELS } from './activity-strip.ts';
import { anvilIcon, lockIcon } from './icons.ts';
import { percent, URGENCY_TONE } from './urgency.ts';
import { renderRunningFor, renderSince, type ViewClock } from './short-time.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

type Running = Queue['running'][number];

type Work = Pick<Running, 'kind' | 'repository' | 'number' | 'url' | 'title'>;

type Queued = Extract<Queue['entries'][number], { kind: 'dispatch' }>;

type Held = Extract<Queue['held'][number], { kind: 'dispatch' }>;

const referenceOf = ({ kind, number }: Work): string => `${kind === 'dispatch' ? '' : 'PR '}#${number}`;

const TITLE = 'min-w-0 text-sm leading-5 font-semibold break-words text-fg [grid-area:title]';
const TITLE_LINK = `${TITLE} rounded-sm no-underline hover:underline`;

const renderTitle = (work: Work, href: string): Html => {
  const title = work.title ?? `${work.repository} ${referenceOf(work)}`;
  const external = isGithubUrl(work.url) && href === work.url;
  if (!external && href === work.url) return html`<span data-title class="${TITLE}">${title}</span>`;
  return html`<a data-title href="${href}"${external ? html` target="_blank" rel="noopener noreferrer"` : ''} class="${TITLE_LINK}">${title}</a>`;
};

const renderReference = (work: Work): Html => {
  const reference = referenceOf(work);
  return isGithubUrl(work.url)
    ? html`<a href="${work.url}" target="_blank" rel="noopener noreferrer" class="rounded-sm font-semibold text-forge no-underline hover:underline">${reference}</a>`
    : html`<span class="font-semibold">${reference}</span>`;
};

const renderTags = (work: Work, rest: Html): Html =>
  html`<div class="mt-1.5 flex min-h-[22px] min-w-0 flex-wrap items-center gap-x-[9px] gap-y-1.5 text-xs [grid-area:tags] lg:mt-1"><span class="inline-flex h-[22px] items-center rounded-md border border-line-strong px-[7px] font-semibold whitespace-nowrap">${work.repository}</span> ${renderReference(work)} ${rest}</div>`;

const CHIP = 'inline-flex h-[22px] items-center rounded-full bg-raised px-[9px] font-semibold whitespace-nowrap';

const RAIL = "relative border-b border-line py-[11px] pr-3.5 pl-[38px] last:border-b-0 before:absolute before:top-0 before:bottom-0 before:left-[17px] before:border-l-2 before:border-line-strong before:content-[''] first:before:top-5 last:before:bottom-auto last:before:h-5 only:before:hidden lg:py-2 lg:pr-4 lg:pl-11";

const ROW = `${RAIL} grid lg:items-center`;

const ACTION_ROW = `${ROW} grid-cols-1 [grid-template-areas:'title'_'tags'_'action'] lg:grid-cols-[minmax(0,1fr)_auto] lg:[grid-template-areas:'title_action'_'tags_action']`;

const RUNNING_MARK = 'absolute top-[13px] left-2.5 size-4 rounded-full bg-forge ring-4 ring-forge/25';

const renderOpenRun = (href: string): Html =>
  html`<a href="${href}" class="mt-[9px] inline-flex h-11 items-center justify-center rounded-lg border border-line-strong px-[13px] text-[13.5px] font-bold whitespace-nowrap text-fg no-underline [grid-area:action] hover:bg-raised lg:mt-0 lg:ml-4">Open run</a>`;

const renderRunning = (work: Running, clock: ViewClock): Html => {
  const run = work.runId === null ? null : `/next/runs/${encodeURIComponent(work.runId)}`;
  return html`<li data-timeline-row="running" class="${ACTION_ROW}"><span aria-hidden="true" class="${RUNNING_MARK}"></span>
    ${renderTitle(work, run ?? work.url)}
    ${renderTags(work, html`<span class="${CHIP} text-forge">${KIND_LABELS[work.kind]}</span> <span class="whitespace-nowrap tabular-nums">${renderRunningFor(work.since, clock)}</span> ${renderSince(work.since, clock, 'Started')}`)}
    ${run === null ? '' : renderOpenRun(run)}
  </li>`;
};

const QUEUED_MARK = 'absolute top-3.5 left-[11px] size-3.5 rounded-full border-2';

const renderSpec = ({ parent }: Queued | Held): Html | '' => {
  if (parent === null) return '';
  const label = `spec #${parent.number}`;
  return isGithubUrl(parent.url)
    ? html`<a href="${parent.url}" target="_blank" rel="noopener noreferrer" title="#${parent.number} ${parent.title}" class="rounded-sm whitespace-nowrap text-muted no-underline hover:underline">${label}</a>`
    : html`<span title="#${parent.number} ${parent.title}" class="whitespace-nowrap text-muted">${label}</span>`;
};

const SLOT_CHIP = 'mt-1.5 mr-[9px] inline-flex h-6 min-w-[74px] items-center justify-center self-center justify-self-start rounded-full bg-raised px-[9px] text-[12.5px] font-bold whitespace-nowrap [grid-area:urgency] lg:mt-px lg:mr-0 lg:self-start';

const SOURCE = 'mt-1.5 min-w-0 self-center text-xs break-words [grid-area:source] lg:mt-1 lg:mr-[9px]';

export const sourceText = (source: UrgencySource, home: string): string => {
  switch (source.from) {
    case 'grade':
      return `graded by Jev, ${percent(source.confidence)} sure`;
    case 'uncertain-grade':
      return `Jev said ${source.graded} but was unsure (${percent(source.confidence)})`;
    case 'blocked-ticket':
      return `raised by ${source.repository === home ? '' : source.repository}#${source.number}, which it blocks`;
    case 'no-grade':
      return 'not graded yet';
  }
};

const renderStanding = (standing: QueueStanding, home: string, level: string, source: string): Html =>
  standing.order === 'oldest'
    ? html`<span data-age class="${level} text-fg">${standing.age}</span>`
    : html`<span data-urgency="${standing.level}" title="Urgency ${standing.level}" class="${level} ${URGENCY_TONE[standing.level]}">${standing.level}</span> <span data-urgency-source="${standing.source.from}" class="${source}">${sourceText(standing.source, home)}</span>`;

const QUEUED_ROW = `${ROW} grid-cols-[auto_minmax(0,1fr)] [grid-template-areas:'title_title'_'urgency_source'_'tags_tags'] lg:[grid-template-areas:'urgency_title_title'_'urgency_source_tags'] ultrawide:@max-[40rem]:[grid-template-areas:'urgency_title'_'urgency_source'_'urgency_tags']`;

const URGENCY_COLUMN: Record<QueueStanding['order'], string> = {
  urgency: 'lg:grid-cols-[92px_fit-content(50%)_minmax(0,1fr)] ultrawide:@max-[40rem]:grid-cols-[92px_minmax(0,1fr)]',
  oldest: 'lg:grid-cols-[136px_fit-content(50%)_minmax(0,1fr)] ultrawide:@max-[40rem]:grid-cols-[136px_minmax(0,1fr)]',
};

const renderQueued = (work: Queued, clock: ViewClock, pastLimit: boolean, next: boolean): Html =>
  html`<li data-timeline-row="queued"${next ? html` data-next` : ''} class="${QUEUED_ROW} ${URGENCY_COLUMN[work.standing.order]}${pastLimit ? ' before:border-dashed' : ''}"><span aria-hidden="true" class="${QUEUED_MARK} ${pastLimit ? 'border-held' : 'border-forge'} ${next ? 'bg-forge' : 'bg-surface'}"${next ? html` title="Starts next"` : ''}></span>${next ? html`<span class="sr-only">Starts next</span>` : ''}
    ${renderStanding(work.standing, work.repository, SLOT_CHIP, SOURCE)}
    ${renderTitle(work, work.url)}
    ${renderTags(work, html`${renderSpec(work)} ${renderSince(work.createdAt, clock, 'Opened')}`)}
  </li>`;

const NOTE = `${RAIL} text-[13px] leading-5`;

const GATE_MARK = 'absolute top-2 left-1.5 inline-flex size-6 items-center justify-center rounded-full border-[1.5px] border-dashed border-held bg-held-soft text-held';

const placesLine = (fitting: number, shown: number): string => {
  if (shown !== fitting) return 'The free review places run out here. The tickets below keep their order and wait until a pull request merges or closes.';
  if (fitting === 0) return 'No review place is free. Tickets keep their order and wait until a pull request merges or closes.';
  const above = fitting === 1 ? 'The ticket above fits in the free review place' : `The ${fitting} tickets above fit in the free review places`;
  return `${above}. The rest keep their order and wait until a pull request merges or closes.`;
};

const renderReviewMarker = (fitting: number, shown: number): Html =>
  html`<li data-review-marker class="${NOTE} bg-held-soft before:border-dashed"><span aria-hidden="true" class="${GATE_MARK}">${lockIcon('size-[13px]')}</span>
    <p class="m-0"><strong class="text-held">Review limit.</strong> ${placesLine(fitting, shown)}</p>
  </li>`;

const FIRST_MARK = 'absolute top-4 left-[13px] size-2.5 rotate-45 rounded-sm border-2 border-muted bg-surface';

const counted = (count: number, noun: string): string | null => (count === 0 ? null : `${count} ${noun}${count === 1 ? '' : 's'}`);

const renderStartsFirst = ({ entries }: Queue): Html | '' => {
  const conflicts = entries.filter((entry) => entry.kind === 'conflict-resolution').length;
  const revisions = entries.filter((entry) => entry.kind === 'revision').length;
  const total = conflicts + revisions;
  if (total === 0) return '';
  const due = [counted(conflicts, 'conflict resolution'), counted(revisions, 'revision')].filter((part) => part !== null).join(' and ');
  return html`<li data-starts-first class="${NOTE}"><span aria-hidden="true" class="${FIRST_MARK}"></span>
    <p class="m-0"><strong>${due} ${total === 1 ? 'starts' : 'start'} first.</strong> Conflict resolutions and revisions go ahead of tickets. <a href="${QUEUE_PATH}" class="rounded-sm font-semibold whitespace-nowrap text-forge no-underline hover:underline">See the Queue</a></p>
  </li>`;
};

const renderStartOrder = ({ entries, reviewLimitAfter, newWorkHeld }: Queue, clock: ViewClock, find: OverviewFind | null): Html[] => {
  const firstPastLimit = reviewLimitAfter === null ? undefined : entries[reviewLimitAfter];
  const queued = entries.filter((entry) => entry.kind === 'dispatch');
  const fitting = queued.findIndex((entry) => entry === firstPastLimit);
  const next = newWorkHeld === null && fitting !== 0 ? entries[0] : undefined;
  const shown = queued.flatMap((work, index) => ((find?.ticket(work) ?? true) ? [{ work, pastLimit: fitting !== -1 && index >= fitting }] : []));
  const rows = shown.map(({ work, pastLimit }) => renderQueued(work, clock, pastLimit, work === next));
  const firstShownPastLimit = shown.findIndex(({ pastLimit }) => pastLimit);
  if (firstShownPastLimit !== -1) rows.splice(firstShownPastLimit, 0, renderReviewMarker(fitting, firstShownPastLimit));
  return rows;
};

const renderHeld = (work: Held, clock: ViewClock): Html =>
  html`<li data-timeline-row="held" class="${QUEUED_ROW} ${URGENCY_COLUMN[work.standing.order]} before:border-dashed"><span aria-hidden="true" class="${QUEUED_MARK} border-held bg-surface"></span>
    <span class="${SLOT_CHIP} text-held">held</span>
    ${renderTitle(work, work.url)}
    <span class="${SOURCE} text-held">${holdSentences(work.holds)}</span>
    ${renderTags(work, html`${renderSpec(work)} ${renderStanding(work.standing, work.repository, 'font-bold whitespace-nowrap', 'min-w-0 break-words')} ${renderSince(work.createdAt, clock, 'Opened')}`)}
  </li>`;

export const renderTimeline = (queue: Queue, runningLimit: number, clock: ViewClock, find: OverviewFind | null): Html | '' => {
  const running = queue.running.filter((work) => find?.running(work) ?? true);
  const queued = queue.entries.filter((entry) => entry.kind === 'dispatch').filter((work) => find?.ticket(work) ?? true);
  const held = queue.held.filter((entry) => entry.kind === 'dispatch').filter((work) => find?.ticket(work) ?? true);
  const count = running.length + queued.length + held.length;
  const startsFirst = renderStartsFirst(queue);
  if (count === 0 && (find !== null || startsFirst === '')) return '';
  return html`<section id="with-forge" data-group aria-label="Running, then waiting for a slot" class="@container rounded-[10px] border border-line bg-surface">
    <header class="flex min-h-[42px] flex-wrap items-center gap-x-2.5 gap-y-1 rounded-t-[9px] border-b border-line bg-raised px-3.5 py-2 lg:sticky lg:top-strip lg:z-[5] lg:px-4 ultrawide:top-0"><span aria-hidden="true" class="inline-flex size-4 items-center justify-center text-forge">${anvilIcon('size-4')}</span><h2 class="m-0 text-sm font-bold">Running, then waiting for a slot</h2> <span class="text-sm font-bold tabular-nums">${count}</span> <span class="hidden text-xs text-muted lg:inline">${queue.running.length} of ${runningLimit} running, then the start order</span> <a href="${QUEUE_PATH}" class="ml-auto rounded-sm text-[12.5px] font-semibold whitespace-nowrap text-forge no-underline hover:underline">See the Queue</a></header>
    <ol class="m-0 list-none p-0">${running.map((work) => renderRunning(work, clock))}${startsFirst}${renderStartOrder(queue, clock, find)}${held.map((work) => renderHeld(work, clock))}</ol>
  </section>`;
};
