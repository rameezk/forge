import { ticketKey, type Queue, type SpecRef } from '@forge/shared';
import { runningPullRequestOf, type Board } from './board.ts';
import type { OverviewList, RowSubject } from './overview-list.ts';

interface Findable {
  repository: string;
  number: number | null;
  title: string | null;
  pullRequestNumber?: number | undefined;
  spec?: SpecRef | null;
}

interface FindableTicket extends Findable {
  parent: SpecRef | null;
}

interface FindableRunning extends Findable {
  number: number;
}

export interface OverviewFind {
  inList: (list: OverviewList) => OverviewList;
  ticket: (ticket: FindableTicket) => boolean;
  running: (work: FindableRunning) => boolean;
  inQueue: (queue: Queue) => Queue;
}

const matcherOf = (term: string): ((item: Findable) => boolean) => {
  const sought = term.toLowerCase();
  const soughtNumber = /^#?(\d+)$/.exec(sought)?.[1];
  return ({ repository, number, pullRequestNumber, title, spec }) =>
    [number, pullRequestNumber].some((candidate) => String(candidate) === soughtNumber) || [repository, title, spec?.title].some((text) => text?.toLowerCase().includes(sought) === true);
};

const runningTicketsOf = ({ lanes }: Board): Map<string, Findable[]> => {
  const tickets = new Map<string, Findable[]>();
  for (const { repository, stages } of lanes) {
    for (const card of stages.running) {
      if (card.stage !== 'running') continue;
      const { number, title, parent } = card.ticket;
      const key = ticketKey(repository, runningPullRequestOf(card) ?? number);
      tickets.set(key, [...(tickets.get(key) ?? []), { repository, number, title, spec: parent }]);
    }
  }
  return tickets;
};

export const overviewFind = (term: string, board: Board): OverviewFind | null => {
  if (term === '') return null;
  const matches = matcherOf(term);
  const runningTickets = runningTicketsOf(board);
  const found = <Row extends RowSubject>(rows: Row[]): Row[] => rows.filter(matches);
  const ticket: OverviewFind['ticket'] = (queued) => matches({ ...queued, spec: queued.parent });
  const running: OverviewFind['running'] = (work) => [work, ...(runningTickets.get(ticketKey(work.repository, work.number)) ?? [])].some(matches);
  return {
    inList: (list) => ({
      inReview: list.inReview.filter((row) => matches({ ...row, pullRequestNumber: row.pullRequest.number })),
      failed: found(list.failed),
      blocked: found(list.blocked),
      done: list.done.filter((row) => matches({ ...row, pullRequestNumber: row.merged?.number })),
      readyForHuman: found(list.readyForHuman),
      readyForAgent: found(list.readyForAgent),
      toRefine: found(list.toRefine),
    }),
    ticket,
    running,
    inQueue: (queue) => ({
      ...queue,
      running: queue.running.filter(running),
      entries: queue.entries.filter((entry) => entry.kind !== 'dispatch' || ticket(entry)),
      held: queue.held.filter((entry) => entry.kind !== 'dispatch' || ticket(entry)),
    }),
  };
};
