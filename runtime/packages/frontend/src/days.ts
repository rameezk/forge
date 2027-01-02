import { partsIn } from './format.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const offsetAt = (time: number, timeZone: string): number => {
  const { year, month, day, hour, minute, second } = partsIn(time, timeZone);
  return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)) - Math.floor(time / 1000) * 1000;
};

export const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export const nextDay = (date: string): string => addDays(date, 1);

export interface CoveredDays {
  from?: string;
  to?: string;
}

export const daysFrom = (first: string, day: string): number => Math.round((Date.parse(day) - Date.parse(first)) / DAY_MS);

export interface DaySpan {
  first: string;
  last: string;
  count: number;
}

export const daySpan = (days: string[], covered: CoveredDays, today: string): DaySpan => {
  const sorted = days.toSorted();
  const first = covered.from ?? sorted[0] ?? today;
  const last = covered.to ?? [today, ...sorted].sort().at(-1)!;
  return { first, last, count: daysFrom(first, last) + 1 };
};

export const labelledIndices = (count: number, target: number): number[] => {
  const stride = Math.ceil(count / target);
  return Array.from({ length: Math.ceil(count / stride) }, (_, index) => count - 1 - index * stride);
};

export const startOfDay = (date: string, timeZone: string): number => {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  return midnight - offsetAt(midnight - offsetAt(midnight, timeZone), timeZone);
};

export const dayOf = (time: number, timeZone: string): string => {
  const { year, month, day } = partsIn(time, timeZone);
  return `${year}-${month}-${day}`;
};

const DAY = /^(\d{4})-\d{2}-\d{2}$/;

const FIRST_YEAR = 1970;
const LAST_YEAR = 2200;

export const parseDay = (value: string | undefined): string | undefined => {
  const year = Number(DAY.exec(value ?? '')?.[1]);
  if (!(year >= FIRST_YEAR && year <= LAST_YEAR)) return undefined;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value ? undefined : value;
};

export interface DayRange {
  startedFrom?: number;
  startedBefore?: number;
}

export const dayRange = (from: string | undefined, to: string | undefined, timeZone: string): DayRange => ({
  ...(from === undefined ? {} : { startedFrom: startOfDay(from, timeZone) }),
  ...(to === undefined ? {} : { startedBefore: startOfDay(nextDay(to), timeZone) }),
});

const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export const formatDay = (day: string): string => monthDay.format(new Date(day));

export const formatDayRange = (from: string, to: string): string => {
  const yearOf = (day: string): string => (from.slice(0, 4) === to.slice(0, 4) && day === from ? '' : `, ${day.slice(0, 4)}`);
  return [from, to].map((day) => `${formatDay(day)}${yearOf(day)}`).join(' - ');
};

const dayHeading = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export const formatDayHeading = (day: string, today: string): string => {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  const parts = new Map(dayHeading.formatToParts(new Date(day)).map(({ type, value }) => [type, value]));
  return `${parts.get('weekday')} ${parts.get('day')} ${parts.get('month')}`;
};
