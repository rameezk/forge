import { addDays } from './days.ts';

export const PERIODS = ['day', 'week', 'month'] as const;

export type Period = (typeof PERIODS)[number];

export const PERIOD_LABELS: Record<Period, string> = { day: 'Day', week: 'Week', month: 'Month' };

export const parsePeriod = (value: string | undefined): Period | undefined => PERIODS.find((period) => period === value);

const DAY_MS = 24 * 60 * 60 * 1000;

const daysBetween = (first: string, last: string): number => Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS);

const monthsSinceYearZero = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

const PERIOD_DAYS = { day: 1, week: 7 } as const;

const mondayOf = (day: string): string => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));

export const periodStart = (period: Period, day: string): string => {
  if (period === 'month') return `${day.slice(0, 7)}-01`;
  return period === 'week' ? mondayOf(day) : day;
};

export const periodsBetween = (period: Period, first: string, last: string): number =>
  period === 'month' ? monthsSinceYearZero(last) - monthsSinceYearZero(first) : daysBetween(periodStart(period, first), periodStart(period, last)) / PERIOD_DAYS[period];

export const addPeriods = (period: Period, start: string, count: number): string =>
  period === 'month' ? new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1 + count, 1)).toISOString().slice(0, 10) : addDays(start, count * PERIOD_DAYS[period]);

const AUTOMATIC_COUNT: Record<Period, number> = { day: 30, week: 26, month: 12 };

export const automaticRange = (period: Period, today: string): { from: string; to: string } => ({
  from: addPeriods(period, periodStart(period, today), 1 - AUTOMATIC_COUNT[period]),
  to: today,
});

const WIDEST_DAILY_SPAN = 31;
const WIDEST_WEEKLY_SPAN = 26 * PERIOD_DAYS.week;

export const fittingPeriod = (first: string, last: string): Period => {
  const days = daysBetween(first, last) + 1;
  if (days <= WIDEST_DAILY_SPAN) return 'day';
  return days <= WIDEST_WEEKLY_SPAN ? 'week' : 'month';
};
