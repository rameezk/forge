import { cacheHitRate, formatCost, formatStepDuration, formatTokens } from './format.ts';
import type { Step, StepKind, Trace } from './trace.ts';
import { anchorId } from './transcript-entries.ts';

export const KIND_LABELS: Record<StepKind, string> = {
  generation: 'generation',
  tool: 'tool',
  subagent: 'subagent',
  compaction: 'compaction',
  cache_warm: 'cache warm',
};

export const KIND_TITLES: Record<StepKind, string> = {
  generation: 'A model call',
  tool: 'A tool run asked for by the generation above it',
  subagent: 'A subagent started by the generation above it',
  compaction: 'The summary model call behind a context compaction',
  cache_warm: 'A request that kept the prompt cache warm',
};

export const kindName = (kind: StepKind): string => (kind === 'cache_warm' ? 'cache-warm' : kind);

export const RETRY_TITLE = 'This generation was retried';

export const retryLabel = (retries: number): string => (retries === 1 ? 'retried' : `retried ×${retries}`);

export const BILLED_TITLE = 'The cost OpenRouter billed for this generation';

export const STEP_LIST_PRICE_TITLE = "What this generation would have cost at the model's list price. Not billed.";

export const CACHE_MISS_TITLE = "This call's cache read fell well below the previous call's prompt size, so most of its prompt was not served from the cache";

export const CACHE_MISS_NOTE = `Cache miss: ${CACHE_MISS_TITLE.charAt(0).toLowerCase()}${CACHE_MISS_TITLE.slice(1)}.`;

export const MISSES_TITLE = "Calls whose cache read fell well below the previous call's prompt size";

export const UNNAMED_STEP = 'model not recorded';

export const UNTIMED_NOTE = 'Recorded before step timings';

export const DETAILS_LABEL = 'Step details';

export const NO_STEP_CHOSEN = 'Select a step to see its details.';

export const TRANSCRIPT_LINK_TEXT = 'Open in the full transcript';

export interface TraceDetail {
  meta: { name: string; label: string; value: string | null }[];
  costed: boolean;
  tokens: { name: string; label: string; value: string }[] | null;
  excerpts: { name: 'request' | 'response'; label: string; text: string | null; failed: boolean }[];
  transcriptHref: string;
}

export interface TraceRow {
  key: string;
  depth: number;
  step: Step;
  open: boolean;
  costShare: number;
  timeline: { left: number; width: number } | null;
  duration: string;
  detail: TraceDetail;
  children: TraceRow[];
}

export interface TraceView {
  calls: string;
  cost: string;
  cacheHit: string | null;
  misses: string | null;
  timed: boolean;
  waterfall: boolean;
  rows: TraceRow[];
  all: TraceRow[];
}

interface Axis {
  start: number;
  end: number;
  span: number;
  live: boolean;
}

const axisOf = (trace: Trace, live: boolean): Axis | null =>
  trace.start === null || trace.end === null
    ? null
    : { start: trace.start, end: trace.end, span: Math.max(trace.end - trace.start, 1), live };

const percent = (share: number): number => Number(share.toFixed(2));

const timingOf = (step: Step, axis: Axis | null): Pick<TraceRow, 'open' | 'timeline' | 'duration'> => {
  if (axis === null || step.start === null) return { open: false, timeline: null, duration: '' };
  const open = axis.live && step.end === null;
  const elapsed = Math.max(step.end ?? axis.end, step.start) - step.start;
  return {
    open,
    timeline: { left: percent(((step.start - axis.start) / axis.span) * 100), width: percent((elapsed / axis.span) * 100) },
    duration: open ? 'running' : formatStepDuration(elapsed),
  };
};

const TOKEN_LABELS = [
  ['cache-read', 'Cache read', 'cacheReadTokens'],
  ['cache-write', 'Cache write', 'cacheWriteTokens'],
  ['input', 'Input', 'inputTokens'],
  ['output', 'Output', 'outputTokens'],
] as const;

const metaOf = (step: Step, branch: string | null): TraceDetail['meta'] => {
  const { generation, kind, id } = step;
  const scope = generation === null ? branch : generation.subagent;
  const meta: TraceDetail['meta'] = [];
  if (generation !== null) meta.push({ name: 'generation', label: 'Generation', value: generation.generationId });
  else if (id !== null) meta.push({ name: 'id', label: kind === 'subagent' ? 'Subagent' : 'Tool call', value: id });
  if (scope !== null && kind !== 'subagent') meta.push({ name: 'subagent', label: 'Subagent', value: scope });
  if (generation !== null) {
    meta.push({ name: 'model', label: 'Model', value: generation.servedModel ?? null });
    meta.push({ name: 'provider', label: 'Provider', value: generation.provider ?? null });
  }
  return meta;
};

const excerptsOf = ({ kind, request, response, failed }: Step): TraceDetail['excerpts'] => {
  if (kind === 'tool' || kind === 'subagent') {
    return [
      { name: 'request', label: kind === 'tool' ? 'Command' : 'Task', text: request, failed: false },
      { name: 'response', label: failed ? 'Error' : kind === 'tool' ? 'Output' : 'Report', text: response, failed },
    ];
  }
  return [
    { name: 'request', label: 'Request', text: request, failed: false },
    { name: 'response', label: 'Response', text: response, failed: false },
  ];
};

const detailOf = (step: Step, branch: string | null, runId: string): TraceDetail => {
  const usage = step.generation?.usage ?? null;
  return {
    meta: metaOf(step, branch),
    costed: step.cost !== null || step.kind === 'subagent',
    tokens: usage === null ? null : TOKEN_LABELS.map(([name, label, field]) => ({ name, label, value: formatTokens(usage[field]) })),
    excerpts: excerptsOf(step),
    transcriptHref: `/runs/${encodeURIComponent(runId)}/transcript${step.anchor === null ? '' : `#${anchorId(step.anchor)}`}`,
  };
};

const flatten = (rows: TraceRow[]): TraceRow[] => rows.flatMap((row) => [row, ...flatten(row.children)]);

export const traceViewOf = (trace: Trace, subscription: boolean, runId: string, live: boolean): TraceView => {
  const axis = axisOf(trace, live);
  const rowsOf = (steps: Step[], prefix: string, depth: number, branch: string | null): TraceRow[] =>
    steps.map((step, index) => {
      const key = `${prefix}${index}`;
      return {
        key,
        depth,
        step,
        ...timingOf(step, axis),
        costShare: trace.maxUsd === 0 ? 0 : (step.usd / trace.maxUsd) * 100,
        detail: detailOf(step, branch, runId),
        children: rowsOf(step.children, `${key}-`, depth + 1, step.kind === 'subagent' ? step.id : branch),
      };
    });
  const rows = rowsOf(trace.steps, '', 0, null);
  const hitRate = cacheHitRate(trace.usage);
  return {
    calls: `${trace.calls} ${trace.calls === 1 ? 'call' : 'calls'}`,
    cost: `${formatCost(trace.total)}${subscription ? ' list price' : ''}`,
    cacheHit: hitRate === null ? null : `${hitRate} cache hit`,
    misses: trace.misses === 0 ? null : `${trace.misses} ${trace.misses === 1 ? 'miss' : 'misses'}`,
    timed: trace.timed,
    waterfall: axis !== null,
    rows,
    all: flatten(rows),
  };
};
