import { group, median, quantile } from 'd3-array';
import { modelName, type InsightPoint } from '@forge/shared';
import { dayOf } from './days.ts';

const WORKLOADS_FOR_A_MEDIAN = 5;

export interface Day {
  day: string;
  cost: number;
  workloads: number;
}

export interface Typical {
  median: number;
  low: number;
  high: number;
  previous: number | null;
  change: number | null;
}

export interface Step {
  config: string;
  ranOn: string;
  workloads: number;
  days: Day[];
  typical: Typical | null;
}

interface Run {
  harness: string;
  model: string;
  reasoningEffort: string | null;
  provider: string | null;
  points: InsightPoint[];
}

const continues = (run: Run, point: InsightPoint): boolean =>
  run.harness === point.harness &&
  run.model === point.model &&
  run.reasoningEffort === point.reasoningEffort &&
  (run.provider === null || point.provider === null || run.provider === point.provider);

const runsOf = (points: InsightPoint[]): Run[] => {
  const runs: Run[] = [];
  for (const point of points.toSorted((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))) {
    const run = runs.at(-1);
    if (run !== undefined && continues(run, point)) {
      run.provider ??= point.provider;
      run.points.push(point);
    } else {
      const { harness, model, reasoningEffort, provider } = point;
      runs.push({ harness, model, reasoningEffort, provider, points: [point] });
    }
  }
  return runs;
};

const dailyMedians = (points: InsightPoint[], timeZone: string): Day[] =>
  [...group(points, ({ startTime }) => dayOf(Date.parse(startTime), timeZone))].map(([day, started]) => ({
    day,
    cost: median(started, ({ costUsd }) => costUsd)!,
    workloads: started.length,
  }));

const typicalOf = (points: InsightPoint[], previous: number | null): Typical | null => {
  if (points.length < WORKLOADS_FOR_A_MEDIAN) return null;
  const costs = points.map(({ costUsd }) => costUsd);
  const middle = median(costs)!;
  return {
    median: middle,
    low: quantile(costs, 0.25)!,
    high: quantile(costs, 0.75)!,
    previous,
    change: previous === null || previous === 0 ? null : Math.round((middle / previous - 1) * 100) || 0,
  };
};

export const stepsOf = (points: InsightPoint[], timeZone: string): Step[] => {
  let previous: number | null = null;
  return runsOf(points).map(({ harness, model, reasoningEffort, provider, points: started }) => {
    const typical = typicalOf(started, previous);
    previous = typical?.median ?? previous;
    return {
      config: `${modelName(model)} · ${reasoningEffort ?? 'default'}`,
      ranOn: [harness, ...(provider === null ? [] : [provider])].join(', '),
      workloads: started.length,
      days: dailyMedians(started, timeZone),
      typical,
    };
  });
};
