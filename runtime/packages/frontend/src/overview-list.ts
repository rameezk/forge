import { isInRepository, type Blocker, type SpecRef } from '@forge/shared';
import type { Board, BoardCard, CardUrgency } from './board.ts';
import type { Landed, LandedTicket } from './landed.ts';

export interface RowSubject {
  repository: string;
  number: number;
  title: string;
  url: string;
  spec: SpecRef | null;
  urgency: CardUrgency;
}

export type BlockedStanding = 'queued' | 'ready-for-human' | 'not-handed-off';

export interface NamedBlocker {
  name: string;
  url: string;
}

export interface BlockedRow extends RowSubject {
  blockers: NamedBlocker[];
  unreadableBlockers: number;
  standing: BlockedStanding;
}

export interface DoneRow extends RowSubject {
  merged: { number: number; url: string; auto: boolean } | null;
  closedAt: string;
}

export interface OverviewList {
  blocked: BlockedRow[];
  done: DoneRow[];
}

const plainNormal = (urgency: CardUrgency): boolean => urgency !== null && !('category' in urgency) && urgency.level === 'normal' && !urgency.uncertain;

const standingOf = ({ forHuman, forgeReady, assignees }: { forHuman: boolean; forgeReady: boolean; assignees: readonly unknown[] }): BlockedStanding => {
  if (forHuman || assignees.length > 0) return 'ready-for-human';
  return forgeReady ? 'queued' : 'not-handed-off';
};

const namedBlocker = (blocker: Blocker, github: string): NamedBlocker => ({
  name: isInRepository(blocker, github) ? `#${blocker.number}` : `${blocker.github}#${blocker.number}`,
  url: blocker.url,
});

const mergedBy = ({ dispatch, risk }: BoardCard): DoneRow['merged'] => {
  const pullRequest = dispatch?.pullRequest;
  if (pullRequest == null || pullRequest.state !== 'merged') return null;
  const auto = risk !== null && risk !== 'grading' && 'outcome' in risk && risk.outcome === 'auto-merged';
  return { number: pullRequest.number, url: pullRequest.url, auto };
};

const doneRow = ({ repository, card }: LandedTicket): DoneRow => {
  const { number, title, url, parent, closedAt } = card.ticket;
  return { repository, number, title, url, spec: parent, urgency: card.urgency, closedAt, merged: mergedBy(card) };
};

export const readOverviewList = ({ lanes }: Board, { tickets }: Landed): OverviewList => {
  const blocked = lanes.flatMap(({ repository, github, stages }) =>
    stages.blocked.flatMap((card): BlockedRow[] => {
      if (card.stage !== 'blocked') return [];
      const { number, title, url, parent, blockedBy, unreadableBlockers } = card.ticket;
      return [{ repository, number, title, url, spec: parent, urgency: plainNormal(card.urgency) ? null : card.urgency, blockers: blockedBy.map((blocker) => namedBlocker(blocker, github)), unreadableBlockers, standing: standingOf(card.ticket) }];
    }),
  );
  return { blocked, done: tickets.map(doneRow) };
};
