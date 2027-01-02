import type { GenerationRecord, HarnessEvent, MessageEvent, RunRecord, RunSkillLoad, RunStatus, ToolCallEvent, ToolResultEvent } from '@forge/shared';
import { anchorOf, argumentFields, givenTask, kindsOf, listedEntries, narrationOf, reportMessage, taskText, withoutToolOnlyPreambles, type ScopedEvent, type SubagentGroup, type ToolResults, type TranscriptEntry, type TranscriptFilter } from './transcript-entries.ts';

export type Cost = Pick<RunRecord, 'costStatus' | 'costUsd' | 'costEstimated' | 'unconfirmedEstimateUsd'>;

export type TranscriptShow = 'all' | TranscriptFilter;

export interface FilterChoice {
  show: TranscriptShow;
  label: string;
  query: string;
  count: number;
  selected: boolean;
}

const FILTERS: { show: TranscriptShow; label: string }[] = [
  { show: 'all', label: 'All' },
  { show: 'messages', label: 'Messages' },
  { show: 'tools', label: 'Tool calls' },
  { show: 'errors', label: 'Errors' },
  { show: 'subagents', label: 'Subagents' },
];

export const parseTranscriptShow = (value: string | undefined): TranscriptShow =>
  FILTERS.find(({ show }) => show === value)?.show ?? 'all';

export const transcriptQuery = (show: TranscriptShow): string => (show === 'all' ? '' : `?show=${show}`);

const emptyNoteOf = (recorded: number, show: TranscriptShow): string => {
  if (recorded === 0) return 'No transcript captured.';
  return show === 'all' ? 'No events recorded.' : 'No events match this filter.';
};

export interface SubagentFigures {
  kinds: string[] | undefined;
  status: RunStatus;
  inputTokens: number;
  outputTokens: number;
  cost: Cost;
  messages: string;
}

export interface SubagentCall {
  call: ToolCallEvent;
  failed: boolean;
  task: string;
  taskGiven: boolean;
  cwd: string | undefined;
  narration: string | undefined;
  report: ToolResultEvent | undefined;
  reportMessage: MessageEvent | undefined;
}

export interface GatheredSubagent {
  type: 'subagent';
  scope: string;
  events: ScopedEvent[];
  figures: SubagentFigures;
  spawned: SubagentCall | undefined;
}

export type GatheredEntry = Exclude<TranscriptEntry, SubagentGroup> | GatheredSubagent;

export interface TranscriptRow {
  anchor: number;
  kinds: TranscriptFilter[];
  entry: GatheredEntry;
}

interface GatherContext {
  run: RunRecord;
  results: ToolResults;
  generations: GenerationRecord[];
  kinds: ReadonlyMap<string, string[]>;
}

const subagentStatus = (report: ToolResultEvent | undefined, runStatus: RunStatus): RunStatus => {
  if (report !== undefined) return report.isError ? 'error' : 'success';
  return runStatus === 'running' || runStatus === 'interrupted' ? runStatus : 'error';
};

const subagentCost = (scope: string, { run, generations }: GatherContext): Cost => {
  if (run.costStatus === 'subscription') return { costStatus: 'subscription', costUsd: 0, costEstimated: false, unconfirmedEstimateUsd: 0 };
  const own = generations.filter((generation) => generation.subagent === scope);
  const awaiting = own.filter(
    (generation) => generation.billedCostUsd === null && generation.givenUpAt === null,
  );
  const costEstimated =
    awaiting.length > 0 &&
    awaiting.every((generation) => generation.estimatedCostUsd !== null);
  const billed = own.reduce((sum, generation) => sum + (generation.billedCostUsd ?? 0), 0);
  const costUsd = costEstimated
    ? awaiting.reduce((sum, generation) => sum + (generation.estimatedCostUsd ?? 0), billed)
    : billed;
  const unconfirmedEstimateUsd = own
    .filter((generation) => generation.billedCostUsd === null && generation.givenUpAt !== null)
    .reduce((sum, generation) => sum + (generation.estimatedCostUsd ?? 0), 0);
  if (own.some((generation) => generation.givenUpAt !== null)) {
    return { costStatus: 'unconfirmed', costUsd, costEstimated, unconfirmedEstimateUsd };
  }
  if (
    run.status === 'running' ||
    own.some((generation) => generation.billedCostUsd === null)
  ) {
    return { costStatus: 'pending', costUsd, costEstimated, unconfirmedEstimateUsd };
  }
  return { costStatus: 'billed', costUsd, costEstimated, unconfirmedEstimateUsd };
};

const messageCount = (events: ScopedEvent[]): string => {
  const messages = events.filter((event) => event.type === 'message').length;
  return `${messages} ${messages === 1 ? 'message' : 'messages'}`;
};

const figuresOf = (
  { scope, events }: SubagentGroup,
  shown: ScopedEvent[],
  report: ToolResultEvent | undefined,
  context: GatherContext,
): SubagentFigures => {
  let inputTokens = 0;
  let outputTokens = 0;
  for (const event of events) {
    if (event.type === 'message') {
      inputTokens += event.usage.inputTokens;
      outputTokens += event.usage.outputTokens;
    }
  }
  return {
    kinds: context.kinds.get(scope),
    status: subagentStatus(report, context.run.status),
    inputTokens,
    outputTokens,
    cost: subagentCost(scope, context),
    messages: messageCount(shown),
  };
};

const gatherSubagent = (group: SubagentGroup, context: GatherContext): GatheredSubagent => {
  const { scope, call, events } = group;
  const shown = withoutToolOnlyPreambles(events);
  if (call === undefined) {
    return { type: 'subagent', scope, events: shown, figures: figuresOf(group, shown, undefined, context), spawned: undefined };
  }
  const report = context.results.get(call);
  const reported = reportMessage(shown, report);
  const { cwd } = argumentFields(call.arguments);
  return {
    type: 'subagent',
    scope,
    events: shown.filter((event) => event !== reported),
    figures: figuresOf(group, shown, report, context),
    spawned: {
      call,
      failed: report?.isError === true,
      task: taskText(call.arguments),
      taskGiven: givenTask(call.arguments) !== undefined,
      cwd: typeof cwd === 'string' ? cwd : undefined,
      narration: narrationOf(events, report),
      report,
      reportMessage: reported,
    },
  };
};

const subagentKinds = (loads: RunSkillLoad[]): Map<string, string[]> => {
  const kinds = new Map<string, string[]>();
  for (const { skill, subagent } of loads) {
    if (subagent !== null) {
      kinds.set(subagent, [...(kinds.get(subagent) ?? []), skill].sort((a, b) => a.localeCompare(b)));
    }
  }
  return kinds;
};

export type FullTranscript = ReturnType<typeof readFullTranscript>;

export const readFullTranscript = (
  run: RunRecord,
  events: HarnessEvent[],
  generations: GenerationRecord[],
  skillLoads: RunSkillLoad[],
  show: TranscriptShow,
) => {
  const { entries, positions, results, prompt } = listedEntries(events);
  const context: GatherContext = { run, results, generations, kinds: subagentKinds(skillLoads) };
  const rows: TranscriptRow[] = entries.map((entry) => ({
    anchor: anchorOf(entry, positions),
    kinds: kindsOf(entry, results),
    entry: entry.type === 'subagent' ? gatherSubagent(entry, context) : entry,
  }));
  const ofKind = (kind: TranscriptShow): TranscriptRow[] =>
    kind === 'all' ? rows : rows.filter(({ kinds }) => kinds.includes(kind));
  const filters: FilterChoice[] = FILTERS.map((filter) => ({
    ...filter,
    query: transcriptQuery(filter.show),
    count: ofKind(filter.show).length,
    selected: filter.show === show,
  }));
  return { rows: ofKind(show), filters, emptyNote: emptyNoteOf(events.length, show), results, prompt };
};
