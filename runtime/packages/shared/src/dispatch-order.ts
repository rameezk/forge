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

const issueKey = (github: string, number: number): string => ticketKey(github.toLowerCase(), number);

const tiersOf = (
  frontier: readonly RepositoryFrontier[],
  { priorities, urgencies }: DispatchOrdering,
): Map<string, Tier> => {
  const entries = frontier.flatMap(({ repository, github, tickets }) =>
    tickets.map((ticket) => {
      const key = ticketKey(repository, ticket.number);
      return {
        ticket,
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
  const tiers = new Map<string, Tier>();
  for (const { key, issue, own } of entries) {
    let best = own;
    const seen = new Set([issue]);
    const pending = [...(blocking.get(issue) ?? [])];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (seen.has(next.issue)) continue;
      seen.add(next.issue);
      if (next.ticket.forgeReady) {
        best = { urgency: Math.min(best.urgency, next.own.urgency), priority: Math.max(best.priority, next.own.priority) };
      }
      pending.push(...(blocking.get(next.issue) ?? []));
    }
    tiers.set(key, best);
  }
  return tiers;
};

export const dispatchRefOf = (repository: string, ticket: Pick<Ticket, 'createdAt' | 'number'>): DispatchRef => ({
  repository,
  createdAt: ticket.createdAt,
  number: ticket.number,
});

export const dispatchOrder = (
  frontier: readonly RepositoryFrontier[],
  ordering: DispatchOrdering = OLDEST_FIRST,
): ((a: DispatchRef, b: DispatchRef) => number) => {
  if (ordering.order === 'oldest') return oldestFirst;
  const tiers = tiersOf(frontier, ordering);
  const tierOf = ({ repository, number }: DispatchRef): Tier =>
    tiers.get(ticketKey(repository, number)) ?? { urgency: NORMAL, priority: ordering.priorities.get(repository) ?? 0 };
  return (a, b) => {
    const [left, right] = [tierOf(a), tierOf(b)];
    return left.urgency - right.urgency || right.priority - left.priority || oldestFirst(a, b);
  };
};
