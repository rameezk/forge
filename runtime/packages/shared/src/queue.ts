import { certainUrgencies, dispatchRefOf, rankDispatches, type DispatchOrder, type DispatchRaises, type DispatchRanking, type DispatchRef } from './dispatch-order.ts';
import { holdsNewWork, type DiskReading } from './disk.ts';
import { ticketKey, type DispatchRecord } from './dispatch.ts';
import { blockersOutside, type QueueBlocker } from './queue-blockers.ts';
import { awaitsStart, unblockChains, type Unblocked } from './queue-chains.ts';
import type { RepositoryFrontier, Ticket } from './frontier.ts';
import type { ConflictResolutionRecord } from './conflict-resolution.ts';
import type { RevisedPullRequest, RevisionRecord } from './revision.ts';
import type { Store } from './store/store.ts';
import type { DisplayedUrgencyGrade, UrgencyLevel } from './store/urgency.ts';

export const DEFAULT_QUIET_PERIOD_SECONDS = 600;

export interface QueueRepository {
  on?: { ticket?: string | true; feedback?: string | true; conflict?: string | true };
  priority?: number;
}

export interface QueueSettings {
  repositories: Readonly<Record<string, QueueRepository>>;
  maxConcurrent: number;
  maxOpenPullRequests: number | null;
  order: DispatchOrder;
  quietPeriodSeconds: number;
  disk: DiskReading;
}

export type RepositoryTicket = Ticket & { repository: string };

export type QueuedPullRequest = RevisedPullRequest & { title: string | null; urgency: null };

export type UrgencySource =
  | { from: 'grade'; confidence: number }
  | { from: 'uncertain-grade'; graded: UrgencyLevel; confidence: number }
  | { from: 'blocked-ticket'; repository: string; number: number }
  | { from: 'no-grade' };

export type QueueStanding =
  | { order: 'urgency'; level: UrgencyLevel; source: UrgencySource }
  | { order: 'oldest'; age: string };

export type QueueEntry =
  | ({ kind: 'conflict-resolution' } & QueuedPullRequest)
  | ({ kind: 'revision' } & QueuedPullRequest)
  | ({ kind: 'dispatch'; urgency: DisplayedUrgencyGrade | null; standing: QueueStanding } & RepositoryTicket);

export interface RunningWork {
  kind: QueueEntry['kind'];
  repository: string;
  number: number;
  url: string;
  title: string | null;
  urgency: DisplayedUrgencyGrade | null;
}

export interface RunClock {
  since: string;
  runId: string | null;
}

export type QueueWait =
  | { reason: 'full'; maxConcurrent: number }
  | { reason: 'review-limit'; open: number; maxOpenPullRequests: number };

export type QueueHold =
  | { reason: 'poll-failed' }
  | { reason: 'no-ticket-worker' }
  | { reason: 'branch-rules'; failures: string[] | null };

export interface QueueNewWorkHold {
  reason: 'low-disk';
}

export interface Queue {
  newWorkHeld: QueueNewWorkHold | null;
  running: (RunningWork & RunClock & Unblocked)[];
  entries: (QueueEntry & { reason: string; wait: QueueWait | null } & Unblocked)[];
  reviewLimitAfter: number | null;
  held: (QueueEntry & { holds: QueueHold[] } & Unblocked)[];
  blockers: QueueBlocker[];
  assigned: RepositoryTicket[];
}

const PULL_REQUEST_REASONS = {
  'conflict-resolution': 'Conflicts go ahead of feedback and tickets',
  revision: 'Feedback goes ahead of tickets',
};

const HOUR_MS = 60 * 60 * 1000;

const counted = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? '' : 's'}`;

const ageOf = (createdAt: string, now: string): string => {
  const hours = Math.floor((Date.parse(now) - Date.parse(createdAt)) / HOUR_MS);
  if (hours < 1) return 'open under an hour';
  return `open ${hours < 24 ? counted(hours, 'hour') : counted(Math.floor(hours / 24), 'day')}`;
};

const raisedReason = (raise: string, { repository, number }: DispatchRef, raised = 'Raised'): string =>
  `${raised} to ${raise} by ${repository}#${number}, which it blocks`;

type UrgencyStanding = Extract<QueueStanding, { order: 'urgency' }>;

const gradeStanding = (grade: DisplayedUrgencyGrade | null): UrgencyStanding => {
  const order = 'urgency';
  if (grade === null) return { order, level: 'normal', source: { from: 'no-grade' } };
  const { level, confidence, uncertain } = grade;
  return uncertain
    ? { order, level: 'normal', source: { from: 'uncertain-grade', graded: level, confidence } }
    : { order, level, source: { from: 'grade', confidence } };
};

const urgencyReason = (grade: DisplayedUrgencyGrade | null): string => {
  const { level, source } = gradeStanding(grade);
  if (source.from === 'no-grade') return 'No urgency grade, so ordered as normal';
  if (source.from === 'uncertain-grade') return `Urgency graded ${source.graded} but uncertain, so ordered as normal`;
  return `${level[0]!.toUpperCase()}${level.slice(1)} urgency`;
};

const sameTicket = (a: DispatchRef, b: DispatchRef): boolean => a.repository === b.repository && a.number === b.number;

const standingReasons = (
  grade: DisplayedUrgencyGrade | null,
  ownPriority: number,
  { urgency, priority }: DispatchRaises,
): string[] => {
  if (urgency !== null && priority !== null && sameTicket(urgency.by, priority.by)) {
    return [raisedReason(`${urgency.level} urgency and repository priority ${priority.value}`, urgency.by)];
  }
  const urgencyClause = urgency === null ? urgencyReason(grade) : raisedReason(`${urgency.level} urgency`, urgency.by);
  if (priority !== null) {
    return [urgencyClause, raisedReason(`repository priority ${priority.value}`, priority.by, 'raised')];
  }
  return ownPriority === 0 ? [urgencyClause] : [urgencyClause, `repository priority ${ownPriority}`];
};

const reasonFor = (
  entry: QueueEntry,
  settings: QueueSettings,
  raisesOf: DispatchRanking['raisesOf'],
  now: string,
): string => {
  if (entry.kind !== 'dispatch') return PULL_REQUEST_REASONS[entry.kind];
  const age = ageOf(entry.createdAt, now);
  if (settings.order === 'oldest') return `Oldest first; ${age}`;
  const ownPriority = settings.repositories[entry.repository]?.priority ?? 0;
  return [...standingReasons(entry.urgency, ownPriority, raisesOf(entry)), age].join('; ');
};

const urgencyStanding = (grade: DisplayedUrgencyGrade | null, { urgency: raise }: DispatchRaises): UrgencyStanding => {
  if (raise === null) return gradeStanding(grade);
  const { repository, number } = raise.by;
  return { order: 'urgency', level: raise.level, source: { from: 'blocked-ticket', repository, number } };
};

const declares = (
  { repositories }: QueueSettings,
  name: string,
  trigger: 'ticket' | 'feedback' | 'conflict',
): boolean => Object.hasOwn(repositories, name) && repositories[name]?.on?.[trigger] !== undefined;

const runningDispatches = (latestDispatches: readonly DispatchRecord[]): Set<string> =>
  new Set(
    latestDispatches
      .filter(({ state }) => state === 'running')
      .map(({ repository, number }) => ticketKey(repository, number)),
  );

const ticketHolds = (settings: QueueSettings, { repository, lastError }: RepositoryFrontier): QueueHold[] => {
  const holds: QueueHold[] = [];
  if (lastError !== null) holds.push({ reason: 'poll-failed' });
  if (!declares(settings, repository, 'ticket')) holds.push({ reason: 'no-ticket-worker' });
  return holds;
};

const readyTickets = (
  store: Store,
  settings: QueueSettings,
  frontier: readonly RepositoryFrontier[],
  running: ReadonlySet<string>,
): { tickets: RepositoryTicket[]; assigned: RepositoryTicket[] } & DispatchRanking => {
  const { compare, raisesOf } = rankDispatches(frontier, {
    order: settings.order,
    priorities: new Map(
      Object.entries(settings.repositories).map(([name, { priority }]) => [name, priority ?? 0]),
    ),
    urgencies: certainUrgencies(store.urgency, frontier, settings.order),
  });
  const ticketStopped = new Set(
    frontier.filter((state) => ticketHolds(settings, state).length > 0).map(({ repository }) => repository),
  );
  const ready = frontier
    .flatMap(({ repository, tickets }) =>
      tickets
        .filter((ticket) => !ticket.blocked && awaitsStart(repository, ticket, running))
        .map((ticket) => ({ ...ticket, repository })),
    );
  return {
    tickets: ready.filter(({ assignees }) => assignees.length === 0).toSorted(compare),
    compare,
    raisesOf,
    assigned: ready.filter(({ repository, assignees }) => assignees.length > 0 && !ticketStopped.has(repository)),
  };
};

const knownTitles = (store: Store, frontier: readonly RepositoryFrontier[]): Map<string, string> =>
  new Map([
    ...store.workloads.mapTicketTitles(),
    ...frontier.flatMap(({ repository, tickets, closed }) =>
      [...closed, ...tickets].map(({ number, title }): [string, string] => [ticketKey(repository, number), title]),
    ),
  ]);

const closedTitle = (
  titles: ReadonlyMap<string, string>,
  closes: ReadonlyMap<string, readonly number[]>,
  repository: string,
  number: number,
): string | null =>
  (closes.get(ticketKey(repository, number)) ?? [])
    .map((closed) => titles.get(ticketKey(repository, closed)))
    .find((title) => title !== undefined) ?? null;

const runningWork = (
  store: Store,
  titles: ReadonlyMap<string, string>,
  closes: ReadonlyMap<string, readonly number[]>,
  latestDispatches: readonly DispatchRecord[],
  now: string,
  unblocked: (work: Pick<QueueEntry, 'kind' | 'repository' | 'number'>) => Unblocked,
): Queue['running'] => {
  const pullRequests = (
    kind: 'revision' | 'conflict-resolution',
    workloads: readonly (RevisionRecord | ConflictResolutionRecord)[],
  ) =>
    workloads.map(({ repository, number, url, state, startedAt, runId }) => ({
      work: { kind, repository, number, url, title: closedTitle(titles, closes, repository, number), urgency: null },
      state,
      startedAt,
      runId,
    }));
  return [
    ...latestDispatches.map(({ repository, number, url, state, startedAt, runId }) => ({
      work: {
        kind: 'dispatch' as const,
        repository,
        number,
        url,
        title: titles.get(ticketKey(repository, number)) ?? null,
        urgency: store.urgency.currentGrade(repository, number),
      },
      state,
      startedAt,
      runId,
    })),
    ...pullRequests('revision', store.workloads.listRevisions(now)),
    ...pullRequests('conflict-resolution', store.workloads.listConflictResolutions(now)),
  ]
    .filter(({ state }) => state === 'running')
    .toSorted((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map(({ work, startedAt, runId }) => {
      const run = runId === null ? undefined : store.runs.getRun(runId);
      return { ...work, since: run?.harnessStartTime ?? run?.startTime ?? startedAt, runId: run?.id ?? null, ...unblocked(work) };
    });
};

const withWaits = (
  store: Store,
  { maxConcurrent, maxOpenPullRequests }: QueueSettings,
  now: string,
  entries: readonly QueueEntry[],
): (QueueEntry & { wait: QueueWait | null })[] => {
  let slots = maxConcurrent - store.workloads.liveWorkloads(now);
  let inReview = store.workloads.dispatchesInReview(now);
  return entries.map((entry) => {
    if (slots <= 0) return { ...entry, wait: { reason: 'full', maxConcurrent } };
    if (entry.kind === 'dispatch' && maxOpenPullRequests !== null && inReview >= maxOpenPullRequests) {
      return { ...entry, wait: { reason: 'review-limit', open: inReview, maxOpenPullRequests } };
    }
    slots -= 1;
    if (entry.kind === 'dispatch') inReview += 1;
    return { ...entry, wait: null };
  });
};

const reviewLimitAfter = (
  store: Store,
  { maxOpenPullRequests }: QueueSettings,
  now: string,
  entries: readonly QueueEntry[],
): number | null => {
  if (maxOpenPullRequests === null) return null;
  const places = Math.max(0, maxOpenPullRequests - store.workloads.dispatchesInReview(now));
  const dispatches = entries.flatMap(({ kind }, index) => (kind === 'dispatch' ? [index] : []));
  return dispatches[places] ?? null;
};

const holdsOn = (
  settings: QueueSettings,
  frontier: readonly RepositoryFrontier[],
): ((entry: QueueEntry) => QueueHold[]) => {
  const repositories = new Map(frontier.map((state) => [state.repository, state]));
  return ({ kind, repository }) => {
    const state = repositories.get(repository);
    const failures = state?.branchRules ?? null;
    const holds = kind === 'dispatch' && state !== undefined ? ticketHolds(settings, state) : [];
    if (failures === null || failures.length > 0) holds.push({ reason: 'branch-rules', failures });
    return holds;
  };
};

export const readQueue = (store: Store, settings: QueueSettings, now: string): Queue => {
  const conflicts = store.workloads
    .conflictsDue(now)
    .filter(({ repository }) => declares(settings, repository, 'conflict'));
  const resolving = new Set(conflicts.map(({ repository, number }) => ticketKey(repository, number)));
  const revisions = store.workloads
    .feedbackDue(now, settings.quietPeriodSeconds)
    .filter(
      ({ repository, number }) =>
        declares(settings, repository, 'feedback') && !resolving.has(ticketKey(repository, number)),
    );
  const frontier = store.frontier.listFrontier();
  const latestDispatches = store.workloads.listDispatches(now);
  const running = runningDispatches(latestDispatches);
  const { tickets, assigned, compare, raisesOf } = readyTickets(store, settings, frontier, running);
  const titles = knownTitles(store, frontier);
  const closes = store.workloads.closesByPullRequest();
  const queued = (pull: RevisedPullRequest): QueuedPullRequest => ({
    ...pull,
    title: closedTitle(titles, closes, pull.repository, pull.number),
    urgency: null,
  });
  const entries: QueueEntry[] = [
    ...conflicts.map((pull): QueueEntry => ({ kind: 'conflict-resolution', ...queued(pull) })),
    ...revisions.map((pull): QueueEntry => ({ kind: 'revision', ...queued(pull) })),
    ...tickets.map((ticket): QueueEntry => {
      const urgency = store.urgency.currentGrade(ticket.repository, ticket.number);
      const standing: QueueStanding =
        settings.order === 'oldest'
          ? { order: 'oldest', age: ageOf(ticket.createdAt, now) }
          : urgencyStanding(urgency, raisesOf(dispatchRefOf(ticket.repository, ticket)));
      return { kind: 'dispatch', ...ticket, urgency, standing };
    }),
  ];
  const holdsOf = holdsOn(settings, frontier);
  const chains = unblockChains(frontier, running, compare);
  const ticketsOf = ({ kind, repository, number }: Pick<QueueEntry, 'kind' | 'repository' | 'number'>) =>
    kind === 'dispatch' ? [number] : (closes.get(ticketKey(repository, number)) ?? []);
  const unblocked = (work: Pick<QueueEntry, 'kind' | 'repository' | 'number'>) => chains.behind(work.repository, ticketsOf(work));
  const startable: QueueEntry[] = [];
  const held: Queue['held'] = [];
  for (const entry of entries) {
    const holds = holdsOf(entry);
    if (holds.length === 0) startable.push(entry);
    else held.push({ ...entry, holds, ...unblocked(entry) });
  }
  const current = runningWork(store, titles, closes, latestDispatches, now, unblocked);
  const inQueue = new Set(
    [...current, ...entries].flatMap((work) => ticketsOf(work).map((number) => ticketKey(work.repository, number))),
  );
  return {
    newWorkHeld: holdsNewWork(settings.disk) ? { reason: 'low-disk' } : null,
    running: current,
    entries: withWaits(store, settings, now, startable).map((entry) => ({
      ...entry,
      reason: reasonFor(entry, settings, raisesOf, now),
      ...unblocked(entry),
    })),
    reviewLimitAfter: reviewLimitAfter(store, settings, now, startable),
    held,
    blockers: blockersOutside(frontier, chains, inQueue, titles, latestDispatches),
    assigned,
  };
};
