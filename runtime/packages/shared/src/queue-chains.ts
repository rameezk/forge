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
  unblocks: UnblockedTicket[];
}

type Unblocks = (repository: string, numbers: readonly number[]) => UnblockedTicket[];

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
    .filter(
      ({ repository, number, blocked, forgeReady, forHuman, assignees }) =>
        blocked && forgeReady && !forHuman && assignees.length === 0 && !running.has(ticketKey(repository, number)),
    )
    .toSorted(compare);
  for (const ticket of queued) {
    const { repository } = ticket;
    const waiter = { repository, issue: issueKey(githubs.get(repository)!, ticket.number), ticket };
    for (const { github, number } of ticket.blockedBy) {
      const blocker = issueKey(github, number);
      waiting.set(blocker, [...(waiting.get(blocker) ?? []), waiter]);
    }
  }
  const behind = (blockers: ReadonlySet<string>, inChain: ReadonlySet<string>): UnblockedTicket[] =>
    [...new Set([...blockers].flatMap((blocker) => waiting.get(blocker) ?? []))]
      .filter(({ issue }) => !inChain.has(issue))
      .map(({ repository, issue, ticket }) => ({
        repository,
        number: ticket.number,
        url: ticket.url,
        title: ticket.title,
        alsoNeeds: ticket.blockedBy
          .filter(({ github, number }) => !blockers.has(issueKey(github, number)))
          .map(({ github, number, url }) => ({ repository: repositories.get(github.toLowerCase()) ?? github, number, url })),
        unreadableBlockers: ticket.unreadableBlockers,
        unblocks: behind(new Set([issue]), new Set([...inChain, issue])),
      }));
  return (repository, numbers) => {
    const github = githubs.get(repository);
    if (github === undefined) return [];
    const roots = new Set(numbers.map((number) => issueKey(github, number)));
    return behind(roots, roots);
  };
};
