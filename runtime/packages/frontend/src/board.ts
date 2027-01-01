import { certainUrgencies, dispatchOrder, dispatchRefOf, dispatchStanding, newestClosedFirst, oldestFirst, ticketKey, type ClosedTicket, type ConflictResolutionRecord, type DisplayedUrgencyGrade, type DispatchOrder, type DispatchOrdering, type DispatchRecord, type FailingGate, type PullRequestWorkloadRecord, type RecordedRiskGrade, type RefinementRequest, type RepositoryFrontier, type RevisionRecord, type RunRecord, type SpecRef, type Store, type Ticket, type UrgencyAttempt } from '@forge/shared';
import { NO_REVIEW, pullRequestReviews, type PullRequestReviews, type PullRequestReviewSettings, type PullRequestRisk } from './pull-request-review.ts';

export const STAGES = ['to-refine', 'blocked', 'ready-for-human', 'ready-for-agent', 'waiting-for-slot', 'running', 'in-review', 'failed', 'done'] as const;

export type Stage = (typeof STAGES)[number];

export interface BoardSettings extends PullRequestReviewSettings {
  dispatchOrder: DispatchOrder;
  repositoryPriorities: Readonly<Record<string, number>>;
}

export interface LiveWorkload {
  kind: 'dispatch' | 'revision' | 'conflict resolution';
  startedAt: string;
  pullRequest: { number: number; url: string } | null;
}

interface UntrackedItem {
  subject: 'issue' | 'pull request';
  number: number;
  url: string;
  title: null;
  parent: null;
}

type RunningSubject = Ticket | ClosedTicket | UntrackedItem;

export const isUntracked = (subject: RunningSubject): subject is UntrackedItem => 'subject' in subject;

export type CardUrgency = DisplayedUrgencyGrade | UrgencyAttempt | null;

interface UrgencyInputs {
  grades: ReadonlyMap<string, DisplayedUrgencyGrade>;
  attempts: ReadonlyMap<string, UrgencyAttempt>;
}

export interface CardState {
  risk: PullRequestRisk;
  held: boolean;
  urgency: CardUrgency;
  dispatch: DispatchRecord | undefined;
  workload: LiveWorkload | undefined;
  runId: string | null;
  attempted: boolean;
  conflictFailedStart: ConflictResolutionRecord | undefined;
  revisionFailedStart: RevisionRecord | undefined;
  sampled?: boolean;
  paused?: boolean;
  gates?: readonly FailingGate[];
}

export type BoardCard =
  | (CardState & { stage: 'to-refine'; ticket: RefinementRequest })
  | (CardState & { stage: 'done'; ticket: ClosedTicket })
  | (CardState & { stage: 'running'; ticket: RunningSubject })
  | (CardState & { stage: Exclude<Stage, 'to-refine' | 'running' | 'done'>; ticket: Ticket });

export const runningPullRequestOf = (card: BoardCard): number | null => {
  if (card.stage !== 'running') return null;
  if (card.workload?.pullRequest != null) return card.workload.pullRequest.number;
  return isUntracked(card.ticket) && card.ticket.subject === 'pull request' ? card.ticket.number : null;
};

export type BoardStages = Record<Stage, BoardCard[]>;

export interface SpecBand {
  spec: SpecRef | null;
  stages: BoardStages;
  count: number;
}

export type BoardLane = RepositoryFrontier & { stages: BoardStages; specBands: SpecBand[] };

export interface Board {
  lanes: BoardLane[];
  totals: Record<Stage, number>;
  running: number;
}

const emptyStages = (): BoardStages => Object.fromEntries(STAGES.map((stage) => [stage, [] as BoardCard[]])) as BoardStages;

const specOf = (card: BoardCard): SpecRef | null => (card.stage === 'to-refine' ? null : card.ticket.parent);

const specBandsOf = (stages: BoardStages): SpecBand[] => {
  const byNumber = new Map<number, SpecBand & { spec: SpecRef }>();
  const loose: SpecBand = { spec: null, stages: emptyStages(), count: 0 };
  for (const stage of STAGES) {
    for (const card of stages[stage]) {
      const spec = specOf(card);
      let band = loose;
      if (spec !== null) {
        const known = byNumber.get(spec.number) ?? { spec, stages: emptyStages(), count: 0 };
        byNumber.set(spec.number, known);
        band = known;
      }
      band.stages[stage].push(card);
      band.count += 1;
    }
  }
  const specs = [...byNumber.values()].sort((a, b) => a.spec.number - b.spec.number);
  return loose.count === 0 ? specs : [...specs, loose];
};

const stageOf = (ticket: Ticket, dispatch: DispatchRecord | undefined): Exclude<Stage, 'to-refine' | 'running' | 'done'> => {
  if (ticket.blocked) return 'blocked';
  if (ticket.forHuman) return 'ready-for-human';
  const standing = dispatchStanding(dispatch);
  if (standing !== null) return standing;
  return ticket.forgeReady ? 'waiting-for-slot' : 'ready-for-agent';
};

const latestSettledOf = <T extends PullRequestWorkloadRecord>(records: readonly T[]): Map<string, T> => {
  const latest = new Map<string, T>();
  for (const record of records) {
    const key = ticketKey(record.repository, record.number);
    const known = latest.get(key);
    if (record.state !== 'running' && (known === undefined || known.id < record.id)) latest.set(key, record);
  }
  return latest;
};

const failedStartOf = <T extends PullRequestWorkloadRecord>(record: T | undefined): T | undefined =>
  record?.reason === 'not-started' ? record : undefined;

type StoredRun = (runId: string | null | undefined) => RunRecord | undefined;

const runningCard = (ticket: RunningSubject, dispatch: DispatchRecord | undefined, workload: LiveWorkload, run: RunRecord | undefined): BoardCard => ({
  stage: 'running',
  ticket,
  dispatch,
  workload: run === undefined ? workload : { ...workload, startedAt: run.harnessStartTime ?? run.startTime },
  runId: run?.id ?? null,
  attempted: false,
  conflictFailedStart: undefined,
  revisionFailedStart: undefined,
  risk: null,
  held: false,
  urgency: null,
});

const untracked = (subject: UntrackedItem['subject'], number: number, url: string): UntrackedItem => ({ subject, number, url, title: null, parent: null });

interface LiveCard {
  startedAt: string;
  card: BoardCard;
}

const liveCards = (
  repository: string,
  onBoard: ReadonlyMap<number, Ticket | ClosedTicket>,
  dispatches: ReadonlyMap<string, DispatchRecord>,
  revisions: readonly RevisionRecord[],
  conflictResolutions: readonly ConflictResolutionRecord[],
  closes: ReadonlyMap<string, readonly number[]>,
  storedRun: StoredRun,
): LiveCard[] => {
  const cards: LiveCard[] = [];
  for (const dispatch of dispatches.values()) {
    if (dispatch.repository !== repository || dispatch.state !== 'running') continue;
    const workload: LiveWorkload = { kind: 'dispatch', startedAt: dispatch.startedAt, pullRequest: null };
    cards.push({ startedAt: dispatch.startedAt, card: runningCard(onBoard.get(dispatch.number) ?? untracked('issue', dispatch.number, dispatch.url), dispatch, workload, storedRun(dispatch.runId)) });
  }
  const pullRequestWorkloads: [LiveWorkload['kind'], readonly PullRequestWorkloadRecord[]][] = [
    ['revision', revisions],
    ['conflict resolution', conflictResolutions],
  ];
  for (const [kind, records] of pullRequestWorkloads) {
    for (const record of records) {
      if (record.repository !== repository || record.state !== 'running') continue;
      const tickets = [...new Set(closes.get(ticketKey(repository, record.number)) ?? [])].filter((number) => onBoard.has(number));
      const workload: LiveWorkload = { kind, startedAt: record.startedAt, pullRequest: { number: record.number, url: record.url } };
      if (tickets.length === 0) {
        cards.push({ startedAt: record.startedAt, card: runningCard(untracked('pull request', record.number, record.url), undefined, { ...workload, pullRequest: null }, storedRun(record.runId)) });
      }
      for (const number of tickets) cards.push({ startedAt: record.startedAt, card: runningCard(onBoard.get(number)!, dispatches.get(ticketKey(repository, number)), workload, storedRun(record.runId)) });
    }
  }
  return cards.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
};

const autoMergedGrade = (reviews: PullRequestReviews, repository: string, dispatch: DispatchRecord | undefined): RecordedRiskGrade | null => {
  const grade = dispatch?.pullRequest == null ? null : reviews.recordedGrade(repository, dispatch.pullRequest.number);
  return grade?.outcome === 'auto-merged' ? grade : null;
};

const buildLanes = (
  frontier: RepositoryFrontier[],
  dispatches: ReadonlyMap<string, DispatchRecord>,
  revisions: readonly RevisionRecord[],
  conflictResolutions: readonly ConflictResolutionRecord[],
  closes: ReadonlyMap<string, readonly number[]>,
  reviews: PullRequestReviews,
  urgencies: UrgencyInputs,
  ordering: DispatchOrdering,
  storedRun: StoredRun,
  attempted: ReadonlySet<string>,
): BoardLane[] => {
  const byOrder = dispatchOrder(frontier, ordering);
  const latestResolution = latestSettledOf(conflictResolutions);
  const latestRevision = latestSettledOf(revisions);
  const lanes = frontier.map((repository) => {
    const urgencyOf = (number: number): CardUrgency => urgencies.attempts.get(ticketKey(repository.repository, number)) ?? urgencies.grades.get(ticketKey(repository.repository, number)) ?? null;
    const attemptedOf = (number: number): boolean => attempted.has(ticketKey(repository.repository, number));
    const stages = emptyStages();
    const onBoard = new Map<number, Ticket | ClosedTicket>([...repository.tickets, ...repository.closed].map((ticket) => [ticket.number, ticket]));
    const live = liveCards(repository.repository, onBoard, dispatches, revisions, conflictResolutions, closes, storedRun);
    const held = new Set(live.flatMap(({ card }) => (card.stage === 'running' && isUntracked(card.ticket) ? [] : [card.ticket.number])));
    for (const request of [...repository.requests].sort(oldestFirst)) {
      stages['to-refine'].push({ stage: 'to-refine', ticket: request, dispatch: undefined, workload: undefined, runId: null, conflictFailedStart: undefined, revisionFailedStart: undefined, risk: null, urgency: null, held: false, attempted: attemptedOf(request.number) });
    }
    for (const ticket of [...repository.tickets].sort((a, b) => byOrder(dispatchRefOf(repository.repository, a), dispatchRefOf(repository.repository, b)))) {
      if (held.has(ticket.number)) continue;
      const dispatch = dispatches.get(ticketKey(repository.repository, ticket.number));
      const stage = stageOf(ticket, dispatch);
      const pullRequest = dispatch?.pullRequest;
      const review = stage === 'in-review' && pullRequest != null ? reviews.of(repository.repository, pullRequest.number) : NO_REVIEW;
      stages[stage].push({
        stage,
        ticket,
        dispatch,
        workload: undefined,
        runId: stage === 'failed' ? (storedRun(dispatch?.runId)?.id ?? null) : null,
        conflictFailedStart: stage === 'in-review' && pullRequest != null ? failedStartOf(latestResolution.get(ticketKey(repository.repository, pullRequest.number))) : undefined,
        revisionFailedStart: stage === 'in-review' && pullRequest != null ? failedStartOf(latestRevision.get(ticketKey(repository.repository, pullRequest.number))) : undefined,
        ...review,
        urgency: urgencyOf(ticket.number),
        attempted: attemptedOf(ticket.number),
      });
    }
    for (const ticket of [...repository.closed].sort(newestClosedFirst)) {
      if (held.has(ticket.number)) continue;
      const dispatch = dispatches.get(ticketKey(repository.repository, ticket.number));
      stages.done.push({ stage: 'done', ticket, dispatch, workload: undefined, runId: null, conflictFailedStart: undefined, revisionFailedStart: undefined, risk: autoMergedGrade(reviews, repository.repository, dispatch), urgency: null, held: false, attempted: attemptedOf(ticket.number) });
    }
    stages.running.push(...live.map(({ card }) => ({ ...card, attempted: attemptedOf(card.ticket.number), urgency: card.stage === 'running' && isUntracked(card.ticket) ? null : urgencyOf(card.ticket.number) })));
    return { ...repository, stages, specBands: specBandsOf(stages) };
  });
  return ordering.order === 'oldest' ? lanes : lanes.toSorted((a, b) => {
    const [left, right] = [a.stages['waiting-for-slot'][0], b.stages['waiting-for-slot'][0]];
    if (left?.stage !== 'waiting-for-slot' || right?.stage !== 'waiting-for-slot') return Number(left === undefined) - Number(right === undefined);
    return byOrder(dispatchRefOf(a.repository, left.ticket), dispatchRefOf(b.repository, right.ticket));
  });
};

const totals = (lanes: readonly BoardLane[]): Board['totals'] =>
  Object.fromEntries(STAGES.map((stage) => [stage, lanes.reduce((sum, lane) => sum + lane.stages[stage].length, 0)])) as Board['totals'];

const keyed = <T extends { repository: string; number: number }>(records: readonly T[]): Map<string, T> =>
  new Map(records.map((record) => [ticketKey(record.repository, record.number), record]));

export const readBoard = (store: Store, settings: BoardSettings, now: Date): Board => {
  const at = now.toISOString();
  const dispatches = store.workloads.listDispatches(at);
  const revisions = store.workloads.listRevisions(at);
  const conflictResolutions = store.workloads.listConflictResolutions(at);
  const frontier = store.frontier.listFrontier();
  const ordering: DispatchOrdering = {
    order: settings.dispatchOrder,
    priorities: new Map(Object.entries(settings.repositoryPriorities)),
    urgencies: certainUrgencies(store.urgency, frontier, settings.dispatchOrder),
  };
  const reviews = pullRequestReviews(store, settings, at);
  const urgencies: UrgencyInputs = { grades: keyed(store.urgency.currentGrades()), attempts: keyed(store.urgency.currentAttempts()) };
  const lanes = buildLanes(frontier, keyed(dispatches), revisions, conflictResolutions, store.workloads.closesByPullRequest(), reviews, urgencies, ordering, (runId) => (runId == null ? undefined : store.runs.getRun(runId)), store.workloads.attemptedTickets());
  return { lanes, totals: totals(lanes), running: store.workloads.liveWorkloads(at) };
};
