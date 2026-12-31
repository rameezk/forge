import { certainUrgencies, rankDispatches, type DispatchOrder, type DispatchRaises, type DispatchRanking, type DispatchRef } from './dispatch-order.ts';
import { ticketKey } from './dispatch.ts';
import { unblockChains, type UnblockedTicket } from './queue-chains.ts';
import type { RepositoryFrontier, Ticket } from './frontier.ts';
import type { ConflictResolutionRecord } from './conflict-resolution.ts';
import type { RevisedPullRequest, RevisionRecord } from './revision.ts';
import type { Store } from './store/store.ts';
import type { DisplayedUrgencyGrade } from './store/urgency.ts';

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
}

export type RepositoryTicket = Ticket & { repository: string };

export type QueuedPullRequest = RevisedPullRequest & { title: string | null; urgency: null };

export type QueueEntry =
  | ({ kind: 'conflict-resolution' } & QueuedPullRequest)
  | ({ kind: 'revision' } & QueuedPullRequest)
  | ({ kind: 'dispatch'; urgency: DisplayedUrgencyGrade | null } & RepositoryTicket);

export interface RunningWork {
  kind: QueueEntry['kind'];
  repository: string;
  number: number;
  url: string;
  title: string | null;
  urgency: DisplayedUrgencyGrade | null;
  unblocks: UnblockedTicket[];
}

export type QueueWait =
  | { reason: 'full'; maxConcurrent: number }
  | { reason: 'review-limit'; open: number; maxOpenPullRequests: number };

export interface Queue {
  running: RunningWork[];
  entries: (QueueEntry & { reason: string; wait: QueueWait | null; unblocks: UnblockedTicket[] })[];
  reviewLimitAfter: number | null;
  held: (QueueEntry & { failures: string[] | null })[];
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

const urgencyReason = (grade: DisplayedUrgencyGrade | null): string => {
  if (grade === null) return 'No urgency grade, so ordered as normal';
  if (grade.uncertain) return `Urgency graded ${grade.level} but uncertain, so ordered as normal`;
  return `${grade.level[0]!.toUpperCase()}${grade.level.slice(1)} urgency`;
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

const declares = (
  { repositories }: QueueSettings,
  name: string,
  trigger: 'ticket' | 'feedback' | 'conflict',
): boolean => Object.hasOwn(repositories, name) && repositories[name]?.on?.[trigger] !== undefined;

const runningDispatches = (store: Store, now: string): Set<string> =>
  new Set(
    store.workloads
      .listDispatches(now)
      .filter(({ state }) => state === 'running')
      .map(({ repository, number }) => ticketKey(repository, number)),
  );

const readyTickets = (
  store: Store,
  settings: QueueSettings,
  frontier: readonly RepositoryFrontier[],
  now: string,
): { tickets: RepositoryTicket[]; assigned: RepositoryTicket[] } & DispatchRanking => {
  const { compare, raisesOf } = rankDispatches(frontier, {
    order: settings.order,
    priorities: new Map(
      Object.entries(settings.repositories).map(([name, { priority }]) => [name, priority ?? 0]),
    ),
    urgencies: certainUrgencies(store.urgency, frontier, settings.order),
  });
  const running = runningDispatches(store, now);
  const ready = frontier
    .filter(({ repository, lastError }) => lastError === null && declares(settings, repository, 'ticket'))
    .flatMap(({ repository, tickets }) =>
      tickets
        .filter(
          (ticket) =>
            ticket.forgeReady &&
            !ticket.blocked &&
            !ticket.forHuman &&
            !running.has(ticketKey(repository, ticket.number)),
        )
        .map((ticket) => ({ ...ticket, repository })),
    );
  return {
    tickets: ready.filter(({ assignees }) => assignees.length === 0).toSorted(compare),
    compare,
    raisesOf,
    assigned: ready.filter(({ assignees }) => assignees.length > 0),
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
  now: string,
  unblocks: (work: Pick<QueueEntry, 'kind' | 'repository' | 'number'>) => UnblockedTicket[],
): RunningWork[] => {
  const pullRequests = (
    kind: 'revision' | 'conflict-resolution',
    workloads: readonly (RevisionRecord | ConflictResolutionRecord)[],
  ) =>
    workloads.map(({ repository, number, url, state, startedAt }) => ({
      work: { kind, repository, number, url, title: closedTitle(titles, closes, repository, number), urgency: null },
      state,
      startedAt,
    }));
  return [
    ...store.workloads.listDispatches(now).map(({ repository, number, url, state, startedAt }) => ({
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
    })),
    ...pullRequests('revision', store.workloads.listRevisions(now)),
    ...pullRequests('conflict-resolution', store.workloads.listConflictResolutions(now)),
  ]
    .filter(({ state }) => state === 'running')
    .toSorted((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map(({ work }) => ({ ...work, unblocks: unblocks(work) }));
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
  const { tickets, assigned, compare, raisesOf } = readyTickets(store, settings, frontier, now);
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
    ...tickets.map((ticket): QueueEntry => ({ kind: 'dispatch', ...ticket, urgency: store.urgency.currentGrade(ticket.repository, ticket.number) })),
  ];
  const rules = new Map(frontier.map(({ repository, branchRules }) => [repository, branchRules]));
  const chainsBehind = unblockChains(frontier, runningDispatches(store, now), compare);
  const unblocks = ({ kind, repository, number }: Pick<QueueEntry, 'kind' | 'repository' | 'number'>) =>
    chainsBehind(repository, kind === 'dispatch' ? [number] : (closes.get(ticketKey(repository, number)) ?? []));
  const startable: QueueEntry[] = [];
  const held: Queue['held'] = [];
  for (const entry of entries) {
    const failures = rules.get(entry.repository) ?? null;
    if (failures?.length === 0) startable.push(entry);
    else held.push({ ...entry, failures });
  }
  return {
    running: runningWork(store, titles, closes, now, unblocks),
    entries: withWaits(store, settings, now, startable).map((entry) => ({
      ...entry,
      reason: reasonFor(entry, settings, raisesOf, now),
      unblocks: unblocks(entry),
    })),
    reviewLimitAfter: reviewLimitAfter(store, settings, now, startable),
    held,
    assigned,
  };
};
