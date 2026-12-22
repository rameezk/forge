import type { ReviewLimitView, Ticket } from '@forge/shared';

export interface ReviewSlots {
  pullRequests: number;
  running: number;
  limit: number | null;
}

export interface HoldCandidate {
  column: string;
  ticket: object;
}

export interface HoldLane {
  columns: { 'waiting-for-slot': readonly HoldCandidate[]; failed: readonly HoldCandidate[] };
}

export const reviewTaken = ({ pullRequests, running }: ReviewSlots): number => pullRequests + running;

export const reviewFull = (review: ReviewSlots): boolean => review.limit !== null && reviewTaken(review) >= review.limit;

const isTicket = (ticket: object): ticket is Ticket => 'forgeReady' in ticket;

export const isHeldByReviewLimit = ({ column, ticket }: HoldCandidate, full: boolean): boolean =>
  full && (column === 'waiting-for-slot' || column === 'failed') && isTicket(ticket) && ticket.forgeReady && !ticket.blocked && !ticket.forHuman;

export const reviewLimit = (review: ReviewSlots, lanes: readonly HoldLane[]): ReviewLimitView => {
  const full = reviewFull(review);
  return {
    limit: review.limit,
    taken: reviewTaken(review),
    openPullRequests: review.pullRequests,
    onTheWay: review.running,
    full,
    heldBack: lanes.reduce((sum, { columns }) => sum + [...columns['waiting-for-slot'], ...columns.failed].filter((card) => isHeldByReviewLimit(card, full)).length, 0),
  };
};
