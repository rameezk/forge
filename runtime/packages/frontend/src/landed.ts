import type { Board } from './board.ts';
import { addDays, dayOf } from './days.ts';

const LANDED_DAYS = 7;

export interface LandedDay {
  date: string;
  count: number;
}

export interface Landed {
  days: LandedDay[];
  total: number;
  today: number;
}

export const readLanded = ({ lanes }: Board, timeZone: string, now: Date): Landed => {
  const closed = lanes.flatMap(({ stages }) => stages.done).flatMap((card) => (card.stage === 'done' ? [dayOf(Date.parse(card.ticket.closedAt), timeZone)] : []));
  const today = dayOf(now.getTime(), timeZone);
  const days = Array.from({ length: LANDED_DAYS }, (_, index) => {
    const date = addDays(today, index + 1 - LANDED_DAYS);
    return { date, count: closed.filter((day) => day === date).length };
  });
  return { days, total: days.reduce((sum, { count }) => sum + count, 0), today: days.at(-1)!.count };
};
