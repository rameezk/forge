import { isGithubUrl, QUEUE_PATH, type Queue } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatElapsed } from '../../format.ts';
import { holdLine } from '../../queue-wording.ts';
import { KIND_LABELS } from './activity-strip.ts';
import { anvilIcon } from './icons.ts';
import { shortTime, type ViewClock } from './short-time.ts';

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

const ROW = "relative grid grid-cols-1 border-b border-line py-[11px] pr-3.5 pl-[38px] last:border-b-0 before:absolute before:top-0 before:bottom-0 before:left-[17px] before:border-l-2 before:border-line-strong before:content-[''] first:before:top-5 last:before:bottom-auto last:before:h-5 only:before:hidden [grid-template-areas:'title'_'tags'_'action'] lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-x-4 lg:py-2 lg:pr-4 lg:pl-11 lg:[grid-template-areas:'title_action'_'tags_action']";

const RUNNING_MARK = 'absolute top-[13px] left-2.5 size-4 rounded-full bg-forge ring-4 ring-forge/25';

const renderSince = (iso: string, clock: ViewClock, label: string): Html =>
  html`<span class="whitespace-nowrap text-muted tabular-nums lg:ml-auto">since ${shortTime(iso, clock, label)}</span>`;

const renderOpenRun = (href: string): Html =>
  html`<a href="${href}" class="mt-[9px] inline-flex h-11 items-center justify-center rounded-lg border border-line-strong px-[13px] text-[13.5px] font-bold whitespace-nowrap text-fg no-underline [grid-area:action] hover:bg-raised lg:mt-0">Open run</a>`;

const renderRunning = (work: Running, clock: ViewClock): Html => {
  const run = work.runId === null ? null : `/next/runs/${encodeURIComponent(work.runId)}`;
  return html`<li data-timeline-row="running" class="${ROW}"><span aria-hidden="true" class="${RUNNING_MARK}"></span>
    ${renderTitle(work, run ?? work.url)}
    ${renderTags(work, html`<span class="${CHIP} text-forge">${KIND_LABELS[work.kind]}</span> <span class="whitespace-nowrap tabular-nums">running <span data-elapsed-since="${work.since}">${formatElapsed(clock.now.getTime() - Date.parse(work.since))}</span></span> ${renderSince(work.since, clock, 'Started')}`)}
    ${run === null ? '' : renderOpenRun(run)}
  </li>`;
};

const QUEUED_MARK = 'absolute top-3.5 left-[11px] size-3.5 rounded-full border-2 bg-surface';

const renderSpec = ({ parent }: Queued | Held): Html | '' => {
  if (parent === null) return '';
  const label = `spec #${parent.number}`;
  return isGithubUrl(parent.url)
    ? html`<a href="${parent.url}" target="_blank" rel="noopener noreferrer" title="#${parent.number} ${parent.title}" class="rounded-sm whitespace-nowrap text-muted no-underline hover:underline">${label}</a>`
    : html`<span title="#${parent.number} ${parent.title}" class="whitespace-nowrap text-muted">${label}</span>`;
};

const renderQueued = (work: Queued, clock: ViewClock): Html =>
  html`<li data-timeline-row="queued" class="${ROW}"><span aria-hidden="true" class="${QUEUED_MARK} border-forge"></span>
    ${renderTitle(work, work.url)}
    ${renderTags(work, html`${renderSpec(work)} ${renderSince(work.createdAt, clock, 'Opened')}`)}
  </li>`;

const renderHeld = (work: Held, clock: ViewClock): Html =>
  html`<li data-timeline-row="held" class="${ROW} before:border-dashed"><span aria-hidden="true" class="${QUEUED_MARK} border-held"></span>
    ${renderTitle(work, work.url)}
    ${renderTags(work, html`${renderSpec(work)} <span class="${CHIP} text-held">held</span> <span class="min-w-0 break-words text-held">${work.holds.map(holdLine).join('. ')}</span> ${renderSince(work.createdAt, clock, 'Opened')}`)}
  </li>`;

export const renderTimeline = (queue: Queue, runningLimit: number, clock: ViewClock): Html | '' => {
  const queued = queue.entries.filter((entry) => entry.kind === 'dispatch');
  const held = queue.held.filter((entry) => entry.kind === 'dispatch');
  const count = queue.running.length + queued.length + held.length;
  if (count === 0) return '';
  return html`<section id="with-forge" data-group aria-label="Running, then waiting for a slot" class="rounded-[10px] border border-line bg-surface">
    <header class="flex min-h-[42px] flex-wrap items-center gap-x-2.5 gap-y-1 rounded-t-[9px] border-b border-line bg-raised px-3.5 py-2 lg:sticky lg:top-strip lg:z-[5] lg:px-4"><span aria-hidden="true" class="inline-flex size-4 items-center justify-center text-forge">${anvilIcon('size-4')}</span><h2 class="m-0 text-sm font-bold">Running, then waiting for a slot</h2> <span class="text-sm font-bold tabular-nums">${count}</span> <span class="hidden text-xs text-muted lg:inline">${queue.running.length} of ${runningLimit} running, then the start order</span> <a href="${QUEUE_PATH}" class="ml-auto rounded-sm text-[12.5px] font-semibold whitespace-nowrap text-forge no-underline hover:underline">See the Queue</a></header>
    <ol class="m-0 list-none p-0">${queue.running.map((work) => renderRunning(work, clock))}${queued.map((work) => renderQueued(work, clock))}${held.map((work) => renderHeld(work, clock))}</ol>
  </section>`;
};
