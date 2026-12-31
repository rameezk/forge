import { certainUrgencies, dispatchOrder, type DispatchOrder } from './dispatch-order.ts';
import { ticketKey } from './dispatch.ts';
import type { RepositoryFrontier, Ticket } from './frontier.ts';
import type { RevisedPullRequest } from './revision.ts';
import type { Store } from './store/store.ts';

export interface QueueRepository {
  on?: { ticket?: string; feedback?: string; conflict?: string };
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

export type QueueEntry =
  | ({ kind: 'conflict-resolution' } & RevisedPullRequest)
  | ({ kind: 'revision' } & RevisedPullRequest)
  | ({ kind: 'dispatch' } & RepositoryTicket);

export type QueueWait =
  | { reason: 'branch-rules'; failures: string[] | null }
  | { reason: 'full'; maxConcurrent: number }
  | { reason: 'review-limit'; open: number; maxOpenPullRequests: number };

export interface Queue {
  entries: (QueueEntry & { wait: QueueWait | null })[];
  assigned: RepositoryTicket[];
}

const declares = (
  { repositories }: QueueSettings,
  name: string,
  trigger: 'ticket' | 'feedback' | 'conflict',
): boolean => Object.hasOwn(repositories, name) && repositories[name]?.on?.[trigger] !== undefined;

const queuedTickets = (
  store: Store,
  settings: QueueSettings,
  frontier: readonly RepositoryFrontier[],
  now: string,
): { tickets: RepositoryTicket[]; assigned: RepositoryTicket[] } => {
  const byOrder = dispatchOrder(frontier, {
    order: settings.order,
    priorities: new Map(
      Object.entries(settings.repositories).map(([name, { priority }]) => [name, priority ?? 0]),
    ),
    urgencies: certainUrgencies(store.urgency, frontier, settings.order),
  });
  const running = new Set(
    store.workloads
      .listDispatches(now)
      .filter(({ state }) => state === 'running')
      .map(({ repository, number }) => ticketKey(repository, number)),
  );
  const queued = frontier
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
    tickets: queued.filter(({ assignees }) => assignees.length === 0).toSorted(byOrder),
    assigned: queued.filter(({ assignees }) => assignees.length > 0),
  };
};

const withWaits = (
  store: Store,
  { maxConcurrent, maxOpenPullRequests }: QueueSettings,
  frontier: readonly RepositoryFrontier[],
  now: string,
  entries: readonly QueueEntry[],
): Queue['entries'] => {
  const rules = new Map(frontier.map(({ repository, branchRules }) => [repository, branchRules]));
  let slots = maxConcurrent - store.workloads.liveWorkloads(now);
  let inReview = store.workloads.dispatchesInReview(now);
  return entries.map((entry) => {
    const failures = rules.get(entry.repository) ?? null;
    if (failures?.length !== 0) return { ...entry, wait: { reason: 'branch-rules', failures } };
    if (slots <= 0) return { ...entry, wait: { reason: 'full', maxConcurrent } };
    if (entry.kind === 'dispatch' && maxOpenPullRequests !== null && inReview >= maxOpenPullRequests) {
      return { ...entry, wait: { reason: 'review-limit', open: inReview, maxOpenPullRequests } };
    }
    slots -= 1;
    if (entry.kind === 'dispatch') inReview += 1;
    return { ...entry, wait: null };
  });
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
  const { tickets, assigned } = queuedTickets(store, settings, frontier, now);
  const entries: QueueEntry[] = [
    ...conflicts.map((pull): QueueEntry => ({ kind: 'conflict-resolution', ...pull })),
    ...revisions.map((pull): QueueEntry => ({ kind: 'revision', ...pull })),
    ...tickets.map((ticket): QueueEntry => ({ kind: 'dispatch', ...ticket })),
  ];
  return { entries: withWaits(store, settings, frontier, now, entries), assigned };
};
