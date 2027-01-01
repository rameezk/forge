import { newestClosedFirst } from '@forge/shared';
import type { Board, BoardCard } from './board.ts';
import { addDays, dayOf } from './days.ts';

const LANDED_DAYS = 7;

export interface LandedDay {
  date: string;
  count: number;
}

export interface LandedTicket {
  repository: string;
  card: BoardCard & { stage: 'done' };
}

export interface Landed {
  tickets: LandedTicket[];
  days: LandedDay[];
  total: number;
  today: number;
}

export const readLanded = ({ lanes }: Board, timeZone: string, now: Date): Landed => {
  const closed = lanes.flatMap(({ repository, stages }) =>
    stages.done.flatMap((card) => (card.stage === 'done' ? [{ repository, card, day: dayOf(Date.parse(card.ticket.closedAt), timeZone) }] : [])),
  );
  const today = dayOf(now.getTime(), timeZone);
  const days = Array.from({ length: LANDED_DAYS }, (_, index) => {
    const date = addDays(today, index + 1 - LANDED_DAYS);
    return { date, count: closed.filter(({ day }) => day === date).length };
  });
  const tickets = closed
    .filter(({ day }) => days.some(({ date }) => date === day))
    .map(({ repository, card }) => ({ repository, card }))
    .sort((a, b) => newestClosedFirst(a.card.ticket, b.card.ticket));
  return { tickets, days, total: tickets.length, today: days.at(-1)!.count };
};
