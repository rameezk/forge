import { issueKey } from './dispatch-order.ts';
import { dispatchStanding, ticketKey, type DispatchRecord } from './dispatch.ts';
import type { Blocker, RepositoryFrontier, Ticket } from './frontier.ts';
import type { Chains, Unblocked } from './queue-chains.ts';

export const BLOCKER_STATES = ['in-review', 'failed', 'person', 'not-handed-off', 'outside'] as const;

export type BlockerState = (typeof BLOCKER_STATES)[number];

export type QueueBlocker = { state: BlockerState; clears: string } & Unblocked &
  (
    | { ticket: { repository: string; number: number; url: string; title: string | null } }
    | { ticket: null; unreadable: number; waiting: { repository: string; number: number } }
  );

type Standing = Pick<QueueBlocker, 'state' | 'clears'>;

const standingOf = (ticket: Ticket | undefined, dispatch: DispatchRecord | undefined): Standing => {
  if (ticket?.forHuman === true) return { state: 'person', clears: 'Clears when a person finishes it and closes it' };
  const standing = dispatchStanding(dispatch);
  if (standing === 'in-review') return { state: standing, clears: 'Clears when its pull request is merged' };
  if (ticket !== undefined && ticket.assignees.length > 0) {
    const logins = ticket.assignees.map(({ login }) => login).join(', ');
    return { state: 'person', clears: `Assigned to ${logins}; clears when it is closed or unassigned and handed off` };
  }
  if (ticket?.awaitingRedispatch === true) {
    return { state: 'not-handed-off', clears: 'Needs approving again: a maintainer removes and reapplies ready-for-agent' };
  }
  if (standing === 'failed') {
    return { state: standing, clears: ticket === undefined ? 'Label it ready-for-agent, then apply forge:ready to retry' : 'Apply forge:ready to it to retry' };
  }
  return {
    state: 'not-handed-off',
    clears: ticket === undefined ? 'Label it ready-for-agent, then apply forge:ready' : 'Apply forge:ready to hand it off',
  };
};

export const blockersOutside = (
  frontier: readonly RepositoryFrontier[],
  chains: Chains,
  inQueue: ReadonlySet<string>,
  titles: ReadonlyMap<string, string>,
  latestDispatches: readonly DispatchRecord[],
): QueueBlocker[] => {
  const managed = new Map(frontier.map((state) => [state.github.toLowerCase(), state]));
  const queued = new Set(chains.waiting.map(({ issue }) => issue));
  const dispatches = new Map(
    latestDispatches.map((dispatch) => [ticketKey(dispatch.repository, dispatch.number), dispatch]),
  );
  const direct = new Map<string, Blocker>(
    chains.waiting.flatMap(({ ticket }) =>
      ticket.blockedBy.map((blocker): [string, Blocker] => [issueKey(blocker.github, blocker.number), blocker]),
    ),
  );
  const known = [...direct].flatMap(([issue, { github, number, url }]) => {
    const state = managed.get(github.toLowerCase());
    if (state === undefined) {
      return [{
        state: 'outside' as const,
        clears: 'Forge does not manage its repository; clears when it is closed',
        ticket: { repository: github, number, url, title: null },
        ...chains.behindBlocker(issue),
      }];
    }
    const { repository, tickets } = state;
    const key = ticketKey(repository, number);
    if (queued.has(issue) || inQueue.has(key)) return [];
    return [{
      ...standingOf(tickets.find((ticket) => ticket.number === number), dispatches.get(key)),
      ticket: { repository, number, url, title: titles.get(key) ?? null },
      ...chains.behindBlocker(issue),
    }];
  });
  const unreadable = chains.waiting
    .filter(({ ticket }) => ticket.unreadableBlockers > 0)
    .map((waiter): QueueBlocker => ({
      state: 'outside',
      clears: 'Forge cannot read its repository; clears when it is closed',
      ticket: null,
      unreadable: waiter.ticket.unreadableBlockers,
      waiting: { repository: waiter.repository, number: waiter.ticket.number },
      ...chains.holding(waiter),
    }));
  const rank = (state: BlockerState): number => BLOCKER_STATES.indexOf(state);
  return [
    ...known.toSorted(
      (a, b) =>
        rank(a.state) - rank(b.state) ||
        a.ticket.repository.localeCompare(b.ticket.repository) ||
        a.ticket.number - b.ticket.number,
    ),
    ...unreadable,
  ];
};
