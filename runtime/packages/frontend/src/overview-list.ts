import { isInRepository, ticketKey, type Blocker, type OpenPullRequestView, type SpecRef, type Ticket } from '@forge/shared';
import { runningPullRequestOf, STAGES, type Board, type BoardCard, type BoardLane, type CardUrgency } from './board.ts';
import { failedTicketText } from './outcome.ts';
import type { Landed, LandedTicket } from './landed.ts';
import { isQueued, type Turn, type WhoActs } from './who-acts.ts';

export interface RowSubject {
  repository: string;
  number: number | null;
  title: string | null;
  url: string;
  spec: SpecRef | null;
  urgency: CardUrgency;
}

export interface InReviewRow extends RowSubject {
  pullRequest: OpenPullRequestView;
  needsAPerson: boolean;
}

export interface FailedRow extends RowSubject {
  reason: string;
  runId: string | null;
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

export interface WaitingRow extends RowSubject {
  createdAt: string;
}

export interface ByHandRow extends WaitingRow {
  assignees: string[];
}

export interface HandOffRow extends WaitingRow {
  awaitingRedispatch: boolean;
}

export interface OverviewList {
  inReview: InReviewRow[];
  failed: FailedRow[];
  blocked: BlockedRow[];
  done: DoneRow[];
  readyForHuman: ByHandRow[];
  readyForAgent: HandOffRow[];
  toRefine: WaitingRow[];
}

const NO_REASON_RECORDED = 'no reason recorded';

export const urgencyWorthShowing = (urgency: CardUrgency): CardUrgency =>
  urgency !== null && !('category' in urgency) && urgency.level === 'normal' && !urgency.uncertain ? null : urgency;

type TicketCard = Exclude<BoardCard, { stage: 'to-refine' | 'running' }>;

const subjectOf = (repository: string, { ticket: { number, title, url, parent }, urgency }: TicketCard): RowSubject => ({
  repository,
  number,
  title,
  url,
  spec: parent,
  urgency: urgencyWorthShowing(urgency),
});

const unlisted = (repository: string, url: string): RowSubject => ({ repository, number: null, title: null, url, spec: null, urgency: null });

const subjectsOf = (lane: BoardLane | undefined, { repository, number, url, tickets }: OpenPullRequestView): RowSubject[] => {
  if (lane === undefined) return [unlisted(repository, url)];
  const { stages } = lane;
  const inReview = stages['in-review'].flatMap((card) => (card.stage === 'in-review' && card.dispatch?.pullRequest?.number === number ? [subjectOf(repository, card)] : []));
  if (inReview.length > 0) return inReview;
  const closed = new Set(tickets.map((ticket) => ticket.number));
  for (const stage of STAGES) {
    for (const card of stages[stage]) {
      if (card.stage === 'to-refine' || card.stage === 'running') continue;
      if (card.dispatch?.pullRequest?.number === number || closed.has(card.ticket.number)) return [subjectOf(repository, card)];
    }
  }
  return [unlisted(repository, url)];
};

const standingOf = (ticket: Ticket): BlockedStanding => {
  if (isQueued(ticket)) return 'queued';
  return ticket.forHuman || ticket.assignees.length > 0 ? 'ready-for-human' : 'not-handed-off';
};

const namedBlocker = (blocker: Blocker, github: string): NamedBlocker => ({
  name: isInRepository(blocker, github) ? `#${blocker.number}` : `${blocker.github}#${blocker.number}`,
  url: blocker.url,
});

const mergedBy = ({ dispatch, risk }: BoardCard): DoneRow['merged'] => {
  const pullRequest = dispatch?.pullRequest;
  if (pullRequest == null || pullRequest.state !== 'merged') return null;
  return { number: pullRequest.number, url: pullRequest.url, auto: risk !== null };
};

const doneRow = ({ repository, card }: LandedTicket): DoneRow => ({ ...subjectOf(repository, card), closedAt: card.ticket.closedAt, merged: mergedBy(card) });

export const readOverviewList = ({ lanes }: Board, whoActs: WhoActs, { tickets }: Landed): OverviewList => {
  const running = new Set(
    lanes.flatMap(({ repository, stages }) =>
      stages.running.flatMap((card) => {
        const number = runningPullRequestOf(card);
        return number === null ? [] : [ticketKey(repository, number)];
      }),
    ),
  );
  const position = new Map(lanes.map(({ repository }, index) => [repository, index]));
  const positionOf = ({ repository }: OpenPullRequestView): number => position.get(repository) ?? lanes.length;
  const inReview = whoActs.openPullRequests
    .filter(({ repository, number }) => !running.has(ticketKey(repository, number)))
    .toSorted((a, b) => positionOf(a) - positionOf(b))
    .flatMap((pullRequest): InReviewRow[] => {
      const needsAPerson = whoActs.of(pullRequest.repository, pullRequest.number) === 'needs-a-person';
      return subjectsOf(lanes[positionOf(pullRequest)], pullRequest).map((subject) => ({ ...subject, pullRequest, needsAPerson }));
    });
  const failed = lanes.flatMap(({ repository, stages }) =>
    stages.failed.flatMap((card): FailedRow[] => {
      if (card.stage !== 'failed') return [];
      return [{ ...subjectOf(repository, card), reason: failedTicketText(card.dispatch) ?? NO_REASON_RECORDED, runId: card.runId }];
    }),
  );
  const blocked = lanes.flatMap(({ repository, github, stages }) =>
    stages.blocked.flatMap((card): BlockedRow[] => {
      if (card.stage !== 'blocked') return [];
      const { blockedBy, unreadableBlockers } = card.ticket;
      return [{ ...subjectOf(repository, card), blockers: blockedBy.map((blocker) => namedBlocker(blocker, github)), unreadableBlockers, standing: standingOf(card.ticket) }];
    }),
  );
  const ticketsWhoseTurnIs = (turn: Turn) =>
    lanes.flatMap(({ repository, stages }) =>
      STAGES.flatMap((stage) =>
        stages[stage].flatMap((card) =>
          card.stage !== 'to-refine' && card.stage !== 'running' && card.stage !== 'done' && whoActs.turnOf(repository, card.ticket.number) === turn ? [{ repository, card }] : [],
        ),
      ),
    );
  const readyForHuman = ticketsWhoseTurnIs('to-do-by-hand').map(({ repository, card }) => ({
    ...subjectOf(repository, card),
    createdAt: card.ticket.createdAt,
    assignees: card.ticket.assignees.map(({ login }) => login),
  }));
  const readyForAgent = ticketsWhoseTurnIs('to-hand-off').map(({ repository, card }) => ({
    ...subjectOf(repository, card),
    createdAt: card.ticket.createdAt,
    awaitingRedispatch: card.ticket.awaitingRedispatch === true,
  }));
  const toRefine = lanes.flatMap(({ repository, stages }) =>
    stages['to-refine'].flatMap((card): WaitingRow[] => {
      if (card.stage !== 'to-refine') return [];
      const { number, title, url, createdAt } = card.ticket;
      return [{ repository, number, title, url, createdAt, spec: null, urgency: null }];
    }),
  );
  return { inReview: [...inReview.filter((row) => row.needsAPerson), ...inReview.filter((row) => !row.needsAPerson)], failed, readyForHuman, readyForAgent, toRefine, blocked, done: tickets.map(doneRow) };
};
