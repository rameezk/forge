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

interface Stretch {
  harness: string;
  model: string;
  reasoningEffort: string | null;
  provider: string | null;
  points: InsightPoint[];
}

const continues = (stretch: Stretch, point: InsightPoint): boolean =>
  stretch.harness === point.harness &&
  stretch.model === point.model &&
  stretch.reasoningEffort === point.reasoningEffort &&
  (stretch.provider === null || point.provider === null || stretch.provider === point.provider);

const stretchesOf = (points: InsightPoint[]): Stretch[] => {
  const stretches: Stretch[] = [];
  for (const point of points.toSorted((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))) {
    const stretch = stretches.at(-1);
    if (stretch !== undefined && continues(stretch, point)) {
      stretch.provider ??= point.provider;
      stretch.points.push(point);
    } else {
      const { harness, model, reasoningEffort, provider } = point;
      stretches.push({ harness, model, reasoningEffort, provider, points: [point] });
    }
  }
  return stretches;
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
  return stretchesOf(points).map(({ harness, model, reasoningEffort, provider, points: started }) => {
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
