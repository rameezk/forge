import { ticketKey, type OpenPullRequestView, type SpecRef } from '@forge/shared';
import { STAGES, type Board, type BoardCard, type BoardLane, type CardUrgency } from './board.ts';
import { failedTicketText } from './outcome.ts';
import type { WhoActs } from './who-acts.ts';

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

export interface OverviewList {
  inReview: InReviewRow[];
  failed: FailedRow[];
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

const pullRequestBeingRunOn = (card: BoardCard): number | null => {
  if (card.stage !== 'running') return null;
  if (card.workload?.pullRequest != null) return card.workload.pullRequest.number;
  return 'subject' in card.ticket && card.ticket.subject === 'pull request' ? card.ticket.number : null;
};

const subjectsOf = ({ repository, stages }: BoardLane, { number, url, tickets }: OpenPullRequestView): RowSubject[] => {
  const inReview = stages['in-review'].flatMap((card) => (card.stage === 'in-review' && card.dispatch?.pullRequest?.number === number ? [subjectOf(repository, card)] : []));
  if (inReview.length > 0) return inReview;
  const closed = new Set(tickets.map((ticket) => ticket.number));
  for (const stage of STAGES) {
    for (const card of stages[stage]) {
      if (card.stage === 'to-refine' || card.stage === 'running') continue;
      if (card.dispatch?.pullRequest?.number === number || closed.has(card.ticket.number)) return [subjectOf(repository, card)];
    }
  }
  return [{ repository, number: null, title: null, url, spec: null, urgency: null }];
};

export const readOverviewList = ({ lanes }: Board, whoActs: WhoActs): OverviewList => {
  const inReview = lanes.flatMap((lane) => {
    const running = new Set(lane.stages.running.map(pullRequestBeingRunOn));
    return whoActs.openPullRequests
      .filter((pullRequest) => pullRequest.repository === lane.repository && !running.has(pullRequest.number))
      .flatMap((pullRequest): InReviewRow[] => {
        const needsAPerson = whoActs.of(lane.repository, pullRequest.number) === 'needs-a-person';
        return subjectsOf(lane, pullRequest).map((subject) => ({ ...subject, pullRequest, needsAPerson }));
      });
  });
  const failed = lanes.flatMap(({ repository, stages }) =>
    stages.failed.flatMap((card): FailedRow[] => {
      if (card.stage !== 'failed') return [];
      return [{ ...subjectOf(repository, card), reason: failedTicketText(card.dispatch) ?? NO_REASON_RECORDED, runId: card.runId }];
    }),
  );
  return { inReview: [...inReview.filter((row) => row.needsAPerson), ...inReview.filter((row) => !row.needsAPerson)], failed };
};
