import { ticketKey, type OpenPullRequestView, type SpecRef } from '@forge/shared';
import { runningPullRequestOf, STAGES, type Board, type BoardCard, type BoardLane, type CardUrgency } from './board.ts';
import { failedTicketText } from './outcome.ts';
import type { Turn, WhoActs } from './who-acts.ts';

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

export interface ByHandRow extends RowSubject {
  assignees: string[];
}

export interface HandOffRow extends RowSubject {
  awaitingRedispatch: boolean;
}

export interface OverviewList {
  inReview: InReviewRow[];
  failed: FailedRow[];
  readyForHuman: ByHandRow[];
  readyForAgent: HandOffRow[];
  toRefine: RowSubject[];
}

const NO_REASON_RECORDED = 'no reason recorded';

const plainNormal = (urgency: CardUrgency): boolean => urgency !== null && !('category' in urgency) && urgency.level === 'normal' && !urgency.uncertain;

type TicketCard = Exclude<BoardCard, { stage: 'to-refine' | 'running' }>;

const subjectOf = (repository: string, { ticket: { number, title, url, parent }, urgency }: TicketCard): RowSubject => ({
  repository,
  number,
  title,
  url,
  spec: parent,
  urgency: plainNormal(urgency) ? null : urgency,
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

export const readOverviewList = ({ lanes }: Board, whoActs: WhoActs): OverviewList => {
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
    assignees: 'assignees' in card.ticket ? card.ticket.assignees.map(({ login }) => login) : [],
  }));
  const readyForAgent = ticketsWhoseTurnIs('to-hand-off').map(({ repository, card }) => ({
    ...subjectOf(repository, card),
    awaitingRedispatch: 'awaitingRedispatch' in card.ticket && card.ticket.awaitingRedispatch === true,
  }));
  const toRefine = lanes.flatMap(({ repository, stages }) =>
    stages['to-refine'].flatMap((card): RowSubject[] => {
      if (card.stage !== 'to-refine') return [];
      const { number, title, url } = card.ticket;
      return [{ repository, number, title, url, spec: null, urgency: null }];
    }),
  );
  return { readyForHuman, readyForAgent, toRefine, inReview: [...inReview.filter((row) => row.needsAPerson), ...inReview.filter((row) => !row.needsAPerson)], failed };
};
