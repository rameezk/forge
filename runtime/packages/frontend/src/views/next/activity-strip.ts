import { QUEUE_PATH } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Activity } from '../../display.ts';
import { formatElapsed } from '../../format.ts';
import { reviewFull, reviewTaken, type ReviewSlots } from '../../review-limit.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

type Running = Activity['running'][number];

const KIND_LABELS: Record<Running['kind'], string> = {
  dispatch: 'dispatch',
  revision: 'revision',
  'conflict-resolution': 'conflict resolution',
};

const LIVE_INDICATOR = "order-last ml-auto inline-flex shrink-0 items-center gap-[7px] text-[length:0] text-muted before:size-[7px] before:rounded-full before:bg-current before:content-[''] data-[state=live]:before:bg-landed data-[state=reconnecting]:text-xs data-[state=reconnecting]:before:bg-held lg:ml-0 lg:border-l lg:border-line lg:px-4 min-[90rem]:pr-[22px] min-[90rem]:pl-[18px] min-[90rem]:text-xs";

const STRIP = 'flex h-8 items-center gap-3.5 whitespace-nowrap border-b border-line bg-surface px-3.5 text-xs tabular-nums lg:fixed lg:top-0 lg:right-0 lg:left-[13.5rem] lg:h-strip lg:items-stretch lg:gap-0 lg:px-0 lg:text-[13px] min-[150rem]:left-[15rem]';

const RUNNING_LIMIT = "group flex shrink-0 items-center gap-2 before:size-2 before:rounded-full before:bg-forge before:content-[''] data-[full]:before:bg-held lg:flex-col lg:items-start lg:justify-center lg:gap-0.5 lg:px-[18px] lg:before:hidden";

const WORKLOAD = 'flex min-w-0 flex-[1_0_8.5rem] flex-col justify-center gap-0.5 border-l border-line px-4 text-fg no-underline';

const renderWorkload = ({ kind, repository, number, title, since, runId }: Running, now: number): Html => {
  const reference = `${repository} ${kind === 'dispatch' ? '' : 'PR '}#${number}`;
  const content = html`<span class="flex min-w-0 items-center gap-2 font-semibold"><i class="size-2 shrink-0 rounded-full bg-forge"></i><span class="truncate">${title ?? reference}</span></span> <span class="flex max-h-9 flex-wrap gap-x-2.5 overflow-hidden pl-4 text-xs leading-[18px] text-muted"><span class="font-semibold text-forge">${reference}</span> <span>${KIND_LABELS[kind]}</span> <span>running <span data-elapsed-since="${since}">${formatElapsed(now - Date.parse(since))}</span></span></span>`;
  return runId === null
    ? html`<div data-running-workload title="${title ?? reference}" class="${WORKLOAD}">${content}</div>`
    : html`<a href="/runs/${runId}" data-running-workload title="${title ?? reference}" class="${WORKLOAD} hover:bg-raised">${content}</a>`;
};

const renderRunningLimit = (used: number, limit: number): Html => {
  const full = used >= limit;
  return html`<div data-running-limit${full ? html` data-full` : ''} title="${full ? 'Every running slot is in use' : 'Running slots in use'}" class="${RUNNING_LIMIT}"><span class="hidden lg:block">Running</span> <span class="font-semibold group-data-[full]:text-held lg:font-bold lg:text-forge">${used} of ${limit} <span class="lg:hidden">running</span></span></div>`;
};

const renderWorkloads = (running: Activity['running'], now: number): Html =>
  running.length === 0
    ? html`<span data-idle class="hidden flex-1 items-center border-l border-line px-4 text-muted lg:flex">Nothing is running</span>`
    : html`<div class="hidden min-w-0 flex-1 overflow-x-auto lg:flex">${running.map((workload) => renderWorkload(workload, now))}</div>`;

const PLACES = {
  open: 'bg-person',
  coming: 'border-2 border-forge',
  free: 'border-[1.5px] border-dashed border-muted',
};

const renderPlaces = (place: keyof typeof PLACES, count: number): Html[] =>
  Array.from({ length: count }, () => html`<i data-place="${place}" class="h-[9px] w-3.5 min-w-[5px] shrink rounded-[3px] ${PLACES[place]}"></i>`);

const renderReviewLimit = (review: ReviewSlots): Html | '' => {
  const { limit, pullRequests, running } = review;
  if (limit === null) return '';
  const taken = reviewTaken(review);
  const free = Math.max(0, limit - taken);
  const breakdown = `Forge keeps at most ${limit} pull ${limit === 1 ? 'request' : 'requests'} open or on the way. Now: ${pullRequests} open, ${running} ${running === 1 ? 'dispatch' : 'dispatches'} that will open one.`;
  return html`<a href="${QUEUE_PATH}" data-review-limit${reviewFull(review) ? html` data-full` : ''} title="${breakdown}" class="group flex min-w-0 items-center gap-2 text-fg no-underline lg:flex-col lg:items-start lg:justify-center lg:gap-[5px] lg:border-l lg:border-line lg:px-[18px]"><span class="flex shrink-0 items-baseline gap-1.5 lg:gap-2"><span class="lowercase lg:font-semibold lg:normal-case">Review</span> <span class="font-semibold group-data-[full]:text-held lg:font-bold">${taken} of ${limit} <span class="hidden lg:inline">places</span></span></span> <span role="img" aria-label="${pullRequests} open, ${running} on the way, ${free} free" class="flex min-w-0 gap-1">${renderPlaces('open', pullRequests)}${renderPlaces('coming', running)}${renderPlaces('free', free)}</span></a>`;
};

export const renderActivityStrip = ({ running, runningLimit, review, now }: Activity, version: string | undefined): Html =>
  html`<section data-activity-strip aria-label="What forge is doing now" class="${STRIP}">
    ${renderRunningLimit(running.length, runningLimit)}
    ${renderWorkloads(running, now)}
    ${renderReviewLimit(review)}
    <span id="live" role="status" data-live${version === undefined ? '' : html` data-version="${version}"`} hidden class="${LIVE_INDICATOR}"></span>
  </section>`;
