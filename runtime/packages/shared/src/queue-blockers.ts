import { issueKey } from './dispatch-order.ts';
import { dispatchStanding, ticketKey, type DispatchRecord } from './dispatch.ts';
import type { Blocker, RepositoryFrontier, Ticket } from './frontier.ts';
import type { Chains, Unblocked } from './queue-chains.ts';
import type { Store } from './store/store.ts';

export const BLOCKER_STATES = ['in-review', 'failed', 'person', 'not-handed-off', 'outside'] as const;

export type BlockerState = (typeof BLOCKER_STATES)[number];

export type QueueBlocker = {
  state: BlockerState;
  repository: string | null;
  number: number | null;
  url: string | null;
  title: string | null;
  unreadable: number;
  clears: string;
} & Unblocked;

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
    return { state: 'not-handed-off', clears: 'Needs approving again: apply ready-for-agent to it' };
  }
  if (standing === 'failed') return { state: standing, clears: 'Apply forge:ready to it to retry' };
  return {
    state: 'not-handed-off',
    clears: ticket === undefined ? 'Label it ready-for-agent, then apply forge:ready' : 'Apply forge:ready to hand it off',
  };
};

export const blockersOutside = (
  store: Store,
  frontier: readonly RepositoryFrontier[],
  chains: Chains,
  inQueue: ReadonlySet<string>,
  titles: ReadonlyMap<string, string>,
  now: string,
): QueueBlocker[] => {
  const managed = new Map(frontier.map((state) => [state.github.toLowerCase(), state]));
  const queued = new Set(chains.waiting.map(({ issue }) => issue));
  const dispatches = new Map(
    store.workloads.listDispatches(now).map((dispatch) => [ticketKey(dispatch.repository, dispatch.number), dispatch]),
  );
  const direct = new Map<string, Blocker>(
    chains.waiting.flatMap(({ ticket }) =>
      ticket.blockedBy.map((blocker): [string, Blocker] => [issueKey(blocker.github, blocker.number), blocker]),
    ),
  );
  const known = [...direct].flatMap(([issue, { github, number, url }]): QueueBlocker[] => {
    const state = managed.get(github.toLowerCase());
    if (state === undefined) {
      return [{
        state: 'outside',
        repository: github,
        number,
        url,
        title: null,
        unreadable: 0,
        clears: 'Forge does not manage its repository; clears when it is closed',
        ...chains.behindBlocker(issue),
      }];
    }
    const { repository, tickets } = state;
    const key = ticketKey(repository, number);
    if (queued.has(issue) || inQueue.has(key)) return [];
    return [{
      ...standingOf(tickets.find((ticket) => ticket.number === number), dispatches.get(key)),
      repository,
      number,
      url,
      title: titles.get(key) ?? null,
      unreadable: 0,
      ...chains.behindBlocker(issue),
    }];
  });
  const unreadable = chains.waiting
    .filter(({ ticket }) => ticket.unreadableBlockers > 0)
    .map((waiter): QueueBlocker => ({
      state: 'outside',
      repository: null,
      number: null,
      url: null,
      title: null,
      unreadable: waiter.ticket.unreadableBlockers,
      clears: 'Forge cannot read its repository; clears when it is closed',
      ...chains.holding(waiter),
    }));
  const rank = ({ state }: QueueBlocker): number => BLOCKER_STATES.indexOf(state);
  return [
    ...known.toSorted(
      (a, b) => rank(a) - rank(b) || a.repository!.localeCompare(b.repository!) || a.number! - b.number!,
    ),
    ...unreadable,
  ];
};
