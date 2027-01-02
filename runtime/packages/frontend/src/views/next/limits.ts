import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { reviewTaken, type ReviewSlots } from '../../review-limit.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const SLOTS = {
  used: 'bg-forge group-data-[full]:bg-held',
  free: 'border-[1.5px] border-dashed border-muted',
};

const renderSlot = (slot: keyof typeof SLOTS): Html => html`<i data-slot="${slot}" class="h-[9px] w-[13px] min-w-[5px] shrink rounded-[3px] ${SLOTS[slot]}"></i>`;

export const runningLimitState = (used: number, limit: number): { full: boolean; title: string } => {
  const full = used >= limit;
  return { full, title: full ? 'Every running slot is in use' : 'Running slots in use' };
};

export const renderSlots = (used: number, limit: number): Html => {
  const slots = Array.from({ length: Math.max(used, limit) }, (_, index) => renderSlot(index < used ? 'used' : 'free'));
  return html`<span role="img" aria-label="${used} of ${limit} slots in use" class="flex min-w-0 gap-[3px]">${slots}</span>`;
};

const PLACES = {
  open: 'bg-person',
  coming: 'border-2 border-forge',
  free: 'border-[1.5px] border-dashed border-muted',
};

const renderPlacesOf = (place: keyof typeof PLACES, count: number): Html[] =>
  Array.from({ length: count }, () => html`<i data-place="${place}" class="h-[9px] w-3.5 min-w-[5px] shrink rounded-[3px] ${PLACES[place]}"></i>`);

type LimitedReview = ReviewSlots & { limit: number };

export const renderPlaces = (review: LimitedReview): Html => {
  const { limit, pullRequests, running } = review;
  const free = Math.max(0, limit - reviewTaken(review));
  return html`<span role="img" aria-label="${pullRequests} open, ${running} on the way, ${free} free" class="flex min-w-0 gap-1">${renderPlacesOf('open', pullRequests)}${renderPlacesOf('coming', running)}${renderPlacesOf('free', free)}</span>`;
};

export const reviewBreakdown = ({ limit, pullRequests, running }: LimitedReview): string =>
  `Forge keeps at most ${limit} pull ${limit === 1 ? 'request' : 'requests'} open or on the way. Now: ${pullRequests} open, ${running} ${running === 1 ? 'dispatch' : 'dispatches'} that will open one.`;
