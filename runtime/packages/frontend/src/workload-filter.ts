import { isDiagnosisCategory, UNKNOWN_COHORT, type DiagnosisCategory, type DispatchState, type RunRecord, type TicketTitle } from '@forge/shared';
import { addDays, dayOf, dayRange, parseDay } from './days.ts';
import { automaticRange, type Period } from './periods.ts';

export const STATUSES: readonly DispatchState[] = ['running', 'done', 'failed'];

export interface RangePreset {
  key: string;
  label: string;
  resolve: (today: string) => { from: string; to: string };
}

const lastDays = (count: number) => (today: string) => ({ from: addDays(today, 1 - count), to: today });

export const RANGE_PRESETS: readonly RangePreset[] = [
  { key: 'today', label: 'Today', resolve: lastDays(1) },
  { key: 'yesterday', label: 'Yesterday', resolve: (today) => ({ from: addDays(today, -1), to: addDays(today, -1) }) },
  { key: '7d', label: 'Last 7 days', resolve: lastDays(7) },
  { key: '30d', label: 'Last 30 days', resolve: lastDays(30) },
  { key: 'month', label: 'This month', resolve: (today) => ({ from: `${today.slice(0, 8)}01`, to: today }) },
];

export const ANY_TIME = 'any';

export const ANY_TIME_LABEL = 'Any time';

const hasDates = ({ from, to }: { from?: string; to?: string }): boolean => from !== undefined || to !== undefined;

export const AUTOMATIC = 'auto';

export const AUTOMATIC_LABEL = 'Automatic';

export const isAutomatic = (filter: { range?: string; from?: string; to?: string }): boolean =>
  filter.range === undefined && !hasDates(filter);

export const automaticDays = (now: number, timeZone: string, period: Period = 'day'): { from: string; to: string } => automaticRange(period, dayOf(now, timeZone));

export const parseRange = (value: string | undefined): string | undefined =>
  value === ANY_TIME ? ANY_TIME : RANGE_PRESETS.find((candidate) => candidate.key === value)?.key;

export const currentRange = (filter: { range?: string; from?: string; to?: string }, fallback?: string): string | undefined =>
  hasDates(filter) ? undefined : (filter.range ?? fallback);

export const rangeDays = ({ range, from, to }: { range?: string; from?: string; to?: string }, now: number, timeZone: string): { from?: string; to?: string } => {
  const preset = RANGE_PRESETS.find(({ key }) => key === range);
  const dates = { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
  return preset !== undefined && !hasDates(dates) ? preset.resolve(dayOf(now, timeZone)) : dates;
};

export interface WorkloadFilter {
  range?: string;
  byDefault?: true;
  status?: DispatchState;
  search?: string;
  worker?: string;
  repository?: string;
  model?: string;
  category?: DiagnosisCategory;
  cohort?: string;
  from?: string;
  to?: string;
}

const COHORT_HASH = new RegExp(`^(?:${UNKNOWN_COHORT}|[0-9a-f]{64})$`);

const DEFAULT_RANGE = 'today';

export const parseWorkloadFilter = (query: Record<string, string>): WorkloadFilter => {
  const status = STATUSES.find((candidate) => candidate === query['status']);
  const range = parseRange(query['range']);
  const from = parseDay(query['from']);
  const to = parseDay(query['to']);
  const category = isDiagnosisCategory(query['category']) ? query['category'] : undefined;
  const cohort = (query['cohort'] ?? '').split(',').filter((hash) => COHORT_HASH.test(hash)).join(',') || undefined;
  const search = (query['search'] ?? '').trim().replace(/^#/, '');
  const filter: WorkloadFilter = {
    ...(status === undefined ? {} : { status }),
    ...(search === '' ? {} : { search }),
    ...(query['worker'] ? { worker: query['worker'] } : {}),
    ...(query['repository'] ? { repository: query['repository'] } : {}),
    ...(query['model'] ? { model: query['model'] } : {}),
    ...(category === undefined ? {} : { category }),
    ...(cohort === undefined ? {} : { cohort }),
    ...(range === undefined ? {} : { range }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
  return Object.keys(filter).length === 0 ? { range: DEFAULT_RANGE, byDefault: true } : filter;
};

const matchesSearch = (run: RunRecord, title: string, search: string): boolean => {
  const needle = search.toLowerCase();
  return run.worker.toLowerCase().includes(needle) || title.toLowerCase().includes(needle) || String(run.ticket?.number ?? '') === search;
};

export const filterWorkloads = (
  runs: RunRecord[],
  filter: WorkloadFilter,
  timeZone: string,
  now: number,
  stateOf: (run: RunRecord) => DispatchState,
  categories: ReadonlyMap<string, DiagnosisCategory>,
  cohorts: ReadonlyMap<string, string>,
  titles: ReadonlyMap<string, TicketTitle>,
  ignoreStatus = false,
): RunRecord[] => {
  const days = rangeDays(filter, now, timeZone);
  const { startedFrom, startedBefore } = dayRange(days.from, days.to, timeZone);
  const inCohorts = filter.cohort === undefined ? undefined : new Set(filter.cohort.split(','));
  return runs.filter(
    (run) =>
      (ignoreStatus || filter.status === undefined || stateOf(run) === filter.status) &&
      (filter.search === undefined || matchesSearch(run, titles.get(run.id)?.title ?? '', filter.search)) &&
      (filter.worker === undefined || run.worker === filter.worker) &&
      (filter.repository === undefined || run.ticket?.repository === filter.repository) &&
      (filter.model === undefined || run.model === filter.model) &&
      (filter.category === undefined || categories.get(run.id) === filter.category) &&
      (inCohorts === undefined || inCohorts.has(cohorts.get(run.id) ?? '')) &&
      (startedFrom === undefined || Date.parse(run.startTime) >= startedFrom) &&
      (startedBefore === undefined || Date.parse(run.startTime) < startedBefore),
  );
};

export const isFiltered = (filter: WorkloadFilter): boolean => filter.byDefault !== true && Object.keys(filter).length > 0;

export const PAGE_SIZE = 50;

export const parsePage = (query: Record<string, string>): number => {
  const page = Number(query['page']);
  return Number.isInteger(page) && page > 1 ? page : 1;
};

export interface Page<T> {
  items: T[];
  page: number;
  hasNewer: boolean;
  hasOlder: boolean;
}

export const paginate = <T>(items: T[], requested: number): Page<T> => {
  const last = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.min(requested, last);
  return {
    items: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    page,
    hasNewer: page > 1,
    hasOlder: page < last,
  };
};

export const workloadsHref = (filter: WorkloadFilter, page = 1): string => {
  const { byDefault: _byDefault, ...shown } = filter;
  const entries = Object.entries(shown) as [string, string][];
  const query = new URLSearchParams(page > 1 ? [...entries, ['page', String(page)]] : entries).toString();
  return query === '' ? '/workloads' : `/workloads?${query}`;
};
