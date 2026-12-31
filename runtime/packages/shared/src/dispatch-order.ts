import { ticketKey } from './dispatch.ts';
import { oldestFirst, type RepositoryFrontier, type Ticket } from './frontier.ts';
import { URGENCY_LEVELS, type Urgency, type UrgencyLevel } from './store/urgency.ts';

export type DispatchOrder = 'oldest' | 'urgency';

export interface DispatchOrdering {
  order: DispatchOrder;
  priorities: ReadonlyMap<string, number>;
  urgencies: ReadonlyMap<string, UrgencyLevel>;
}

export type DispatchRef = Pick<Ticket, 'createdAt' | 'number'> & { repository: string };

interface Tier {
  urgency: number;
  priority: number;
}

interface Raise {
  by: DispatchRef;
}

export interface DispatchRaises {
  urgency: (Raise & { level: UrgencyLevel }) | null;
  priority: (Raise & { value: number }) | null;
}

export interface DispatchRanking {
  compare: (a: DispatchRef, b: DispatchRef) => number;
  raisesOf: (ref: DispatchRef) => DispatchRaises;
}

const NO_RAISES: DispatchRaises = { urgency: null, priority: null };

const NORMAL = URGENCY_LEVELS.indexOf('normal');

export const OLDEST_FIRST: DispatchOrdering = {
  order: 'oldest',
  priorities: new Map(),
  urgencies: new Map(),
};

export const certainUrgencies = (
  urgency: Pick<Urgency, 'currentGrade'>,
  frontier: readonly RepositoryFrontier[],
  order: DispatchOrder,
): Map<string, UrgencyLevel> => {
  const urgencies = new Map<string, UrgencyLevel>();
  if (order === 'oldest') return urgencies;
  for (const { repository, tickets } of frontier) {
    for (const { number } of tickets) {
      const grade = urgency.currentGrade(repository, number);
      if (grade !== null && !grade.uncertain) urgencies.set(ticketKey(repository, number), grade.level);
    }
  }
  return urgencies;
};

export const issueKey = (github: string, number: number): string => ticketKey(github.toLowerCase(), number);

const tiersOf = (
  frontier: readonly RepositoryFrontier[],
  { priorities, urgencies }: DispatchOrdering,
): Map<string, Tier & { raises: DispatchRaises }> => {
  const entries = frontier.flatMap(({ repository, github, tickets }) =>
    tickets.map((ticket) => {
      const key = ticketKey(repository, ticket.number);
      return {
        ticket,
        ref: dispatchRefOf(repository, ticket),
        key,
        issue: issueKey(github, ticket.number),
        own: {
          urgency: URGENCY_LEVELS.indexOf(urgencies.get(key) ?? 'normal'),
          priority: priorities.get(repository) ?? 0,
        },
      };
    }),
  );
  const blocking = new Map<string, typeof entries>();
  for (const entry of entries) {
    for (const { github, number } of entry.ticket.blockedBy) {
      const blocker = issueKey(github, number);
      blocking.set(blocker, [...(blocking.get(blocker) ?? []), entry]);
    }
  }
  const tiers = new Map<string, Tier & { raises: DispatchRaises }>();
  for (const { key, issue, own } of entries) {
    const queued: typeof entries = [];
    const seen = new Set([issue]);
    const pending = [...(blocking.get(issue) ?? [])];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (seen.has(next.issue)) continue;
      seen.add(next.issue);
      if (next.ticket.forgeReady) queued.push(next);
      pending.push(...(blocking.get(next.issue) ?? []));
    }
    const urgency = Math.min(own.urgency, ...queued.map((blocked) => blocked.own.urgency));
    const priority = Math.max(own.priority, ...queued.map((blocked) => blocked.own.priority));
    const namedFirst = queued.toSorted(
      (a, b) => Number(a.ticket.assignees.length > 0) - Number(b.ticket.assignees.length > 0) || oldestFirst(a.ref, b.ref),
    );
    const raisedUrgency = urgency < own.urgency ? namedFirst.find((blocked) => blocked.own.urgency === urgency) : undefined;
    const raisedPriority = priority > own.priority ? namedFirst.find((blocked) => blocked.own.priority === priority) : undefined;
    tiers.set(key, {
      urgency,
      priority,
      raises: {
        urgency: raisedUrgency === undefined ? null : { level: URGENCY_LEVELS[urgency]!, by: raisedUrgency.ref },
        priority: raisedPriority === undefined ? null : { value: priority, by: raisedPriority.ref },
      },
    });
  }
  return tiers;
};

export const dispatchRefOf = (repository: string, ticket: Pick<Ticket, 'createdAt' | 'number'>): DispatchRef => ({
  repository,
  createdAt: ticket.createdAt,
  number: ticket.number,
});

export const rankDispatches = (
  frontier: readonly RepositoryFrontier[],
  ordering: DispatchOrdering = OLDEST_FIRST,
): DispatchRanking => {
  if (ordering.order === 'oldest') return { compare: oldestFirst, raisesOf: () => NO_RAISES };
  const tiers = tiersOf(frontier, ordering);
  const tierOf = ({ repository, number }: DispatchRef): Tier =>
    tiers.get(ticketKey(repository, number)) ?? { urgency: NORMAL, priority: ordering.priorities.get(repository) ?? 0 };
  return {
    compare: (a, b) => {
      const [left, right] = [tierOf(a), tierOf(b)];
      return left.urgency - right.urgency || right.priority - left.priority || oldestFirst(a, b);
    },
    raisesOf: ({ repository, number }) => tiers.get(ticketKey(repository, number))?.raises ?? NO_RAISES,
  };
};

export const dispatchOrder = (
  frontier: readonly RepositoryFrontier[],
  ordering: DispatchOrdering = OLDEST_FIRST,
): DispatchRanking['compare'] => rankDispatches(frontier, ordering).compare;
