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

type Unblocks = (repository: string, numbers: readonly number[]) => Unblocked;

export const awaitsStart = (
  repository: string,
  { number, forgeReady, forHuman }: Ticket,
  running: ReadonlySet<string>,
): boolean => forgeReady && !forHuman && !running.has(ticketKey(repository, number));

interface Waiting {
  repository: string;
  issue: string;
  ticket: Ticket;
}

export const unblockChains = (
  frontier: readonly RepositoryFrontier[],
  running: ReadonlySet<string>,
  compare: (a: Ticket & { repository: string }, b: Ticket & { repository: string }) => number,
): Unblocks => {
  const githubs = new Map(frontier.map(({ repository, github }) => [repository, github]));
  const repositories = new Map(frontier.map(({ repository, github }) => [github.toLowerCase(), repository]));
  const waiting = new Map<string, Waiting[]>();
  const queued = frontier
    .flatMap(({ repository, tickets }) => tickets.map((ticket) => ({ ...ticket, repository })))
    .filter((ticket) => ticket.blocked && ticket.assignees.length === 0 && awaitsStart(ticket.repository, ticket, running))
    .toSorted(compare);
  for (const ticket of queued) {
    const { repository } = ticket;
    const waiter = { repository, issue: issueKey(githubs.get(repository)!, ticket.number), ticket };
    for (const { github, number } of ticket.blockedBy) {
      const blocker = issueKey(github, number);
      waiting.set(blocker, [...(waiting.get(blocker) ?? []), waiter]);
    }
  }
  return (repository, numbers) => {
    const listed = new Map<string, boolean>();
    const behind = (blockers: ReadonlySet<string>, inChain: ReadonlySet<string>): UnblockedTicket[] =>
      [...new Set([...blockers].flatMap((blocker) => waiting.get(blocker) ?? []))]
        .filter(({ issue }) => !inChain.has(issue))
        .map(({ repository, issue, ticket }) => {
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
        });
    const github = githubs.get(repository);
    const roots = new Set(github === undefined ? [] : numbers.map((number) => issueKey(github, number)));
    const unblocks = behind(roots, roots);
    return { unblocks, unblockedCount: listed.size };
  };
};
