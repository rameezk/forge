import { issueKey } from './dispatch-order.ts';
import { ticketKey } from './dispatch.ts';
import type { RepositoryFrontier, Ticket } from './frontier.ts';

export interface UnblockedTicket {
  repository: string;
  number: number;
  url: string;
  title: string;
  alsoNeeds: { repository: string; number: number; url: string }[];
  unreadableBlockers: number;
  shownAbove: boolean;
  unblocks: UnblockedTicket[];
}

export interface Unblocked {
  unblocks: UnblockedTicket[];
  unblockedCount: number;
}

export interface QueuedWaiter {
  repository: string;
  issue: string;
  ticket: Ticket;
}

export interface Chains {
  waiting: readonly QueuedWaiter[];
  behind: (repository: string, numbers: readonly number[]) => Unblocked;
  behindBlocker: (blocker: string) => Unblocked;
  holding: (waiter: QueuedWaiter) => Unblocked;
}

export const awaitsStart = (
  repository: string,
  { number, forgeReady, forHuman }: Ticket,
  running: ReadonlySet<string>,
): boolean => forgeReady && !forHuman && !running.has(ticketKey(repository, number));

type Behind = (blockers: ReadonlySet<string>, inChain: ReadonlySet<string>) => UnblockedTicket[];

type Node = (waiter: QueuedWaiter, blockers: ReadonlySet<string>, inChain: ReadonlySet<string>) => UnblockedTicket;

export const unblockChains = (
  frontier: readonly RepositoryFrontier[],
  running: ReadonlySet<string>,
  compare: (a: Ticket & { repository: string }, b: Ticket & { repository: string }) => number,
): Chains => {
  const githubs = new Map(frontier.map(({ repository, github }) => [repository, github]));
  const repositories = new Map(frontier.map(({ repository, github }) => [github.toLowerCase(), repository]));
  const waiting = new Map<string, QueuedWaiter[]>();
  const queued = frontier
    .flatMap(({ repository, tickets }) => tickets.map((ticket) => ({ ...ticket, repository })))
    .filter((ticket) => ticket.blocked && ticket.assignees.length === 0 && awaitsStart(ticket.repository, ticket, running))
    .toSorted(compare);
  const waiters = queued.map((ticket): QueuedWaiter => ({
    repository: ticket.repository,
    issue: issueKey(githubs.get(ticket.repository)!, ticket.number),
    ticket,
  }));
  for (const waiter of waiters) {
    for (const { github, number } of waiter.ticket.blockedBy) {
      const blocker = issueKey(github, number);
      waiting.set(blocker, [...(waiting.get(blocker) ?? []), waiter]);
    }
  }
  const chain = (): { listed: Map<string, boolean>; node: Node; behind: Behind } => {
    const listed = new Map<string, boolean>();
    const node: Node = ({ repository, issue, ticket }, blockers, inChain) => {
      const shownAbove = listed.get(issue) === true;
      let unblocks: UnblockedTicket[] = [];
      if (!listed.has(issue)) {
        listed.set(issue, false);
        unblocks = behind(new Set([issue]), new Set([...inChain, issue]));
        listed.set(issue, unblocks.length > 0);
      }
      return {
        repository,
        number: ticket.number,
        url: ticket.url,
        title: ticket.title,
        alsoNeeds: ticket.blockedBy
          .filter(({ github, number }) => !blockers.has(issueKey(github, number)))
          .map(({ github, number, url }) => ({ repository: repositories.get(github.toLowerCase()) ?? github, number, url })),
        unreadableBlockers: ticket.unreadableBlockers,
        shownAbove,
        unblocks,
      };
    };
    const behind: Behind = (blockers, inChain) =>
      [...new Set([...blockers].flatMap((blocker) => waiting.get(blocker) ?? []))]
        .filter(({ issue }) => !inChain.has(issue))
        .map((waiter) => node(waiter, blockers, inChain));
    return { listed, node, behind };
  };
  const from = (roots: ReadonlySet<string>): Unblocked => {
    const { listed, behind } = chain();
    const unblocks = behind(roots, roots);
    return { unblocks, unblockedCount: listed.size };
  };
  return {
    waiting: waiters,
    behind: (repository, numbers) => {
      const github = githubs.get(repository);
      return from(new Set(github === undefined ? [] : numbers.map((number) => issueKey(github, number))));
    },
    behindBlocker: (blocker) => from(new Set([blocker])),
    holding: (waiter) => {
      const { listed, node } = chain();
      const unblocks = [{ ...node(waiter, new Set(), new Set()), unreadableBlockers: 0 }];
      return { unblocks, unblockedCount: listed.size };
    },
  };
};
