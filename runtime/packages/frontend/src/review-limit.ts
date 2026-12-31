import type { ReviewLimitView, Store, Ticket } from '@forge/shared';
import { readBoard, type BoardSettings } from './board.ts';

export interface ReviewSlots {
  pullRequests: number;
  running: number;
  limit: number | null;
}

export interface HoldCandidate {
  stage: string;
  ticket: object;
}

export interface HoldLane {
  stages: { 'waiting-for-slot': readonly HoldCandidate[]; failed: readonly HoldCandidate[] };
}

export const reviewTaken = ({ pullRequests, running }: ReviewSlots): number => pullRequests + running;

export const reviewFull = (review: ReviewSlots): boolean => review.limit !== null && reviewTaken(review) >= review.limit;

const isTicket = (ticket: object): ticket is Ticket => 'forgeReady' in ticket;

export const isHeldByReviewLimit = ({ stage, ticket }: HoldCandidate, full: boolean): boolean =>
  full && (stage === 'waiting-for-slot' || stage === 'failed') && isTicket(ticket) && ticket.forgeReady && !ticket.blocked && !ticket.forHuman;

export const reviewLimit = (review: ReviewSlots, lanes: readonly HoldLane[]): ReviewLimitView => {
  const full = reviewFull(review);
  return {
    limit: review.limit,
    taken: reviewTaken(review),
    openPullRequests: review.pullRequests,
    onTheWay: review.running,
    full,
    heldBack: lanes.reduce((sum, { stages }) => sum + [...stages['waiting-for-slot'], ...stages.failed].filter((card) => isHeldByReviewLimit(card, full)).length, 0),
  };
};

export const reviewLimitView = (store: Store, settings: BoardSettings & { maxOpenPullRequests: number | null }, now: Date): ReviewLimitView =>
  reviewLimit({ ...store.workloads.reviewSlotsTaken(now.toISOString()), limit: settings.maxOpenPullRequests }, readBoard(store, settings, now).lanes);
