import { hasUnbillableId, rawEventsRef, requestRecordRef, type DiagnosisRecord, type DispatchRecord, type GenerationRecord, type HarnessEvent, type PullRequestRecord, type RunFigures, type RunFingerprint, type RunPullRequestWorkload, type RunRecord, type RunSkillLoad, type Store, type TicketTitle } from '@forge/shared';
import { formatBudget, formatSpan, formatSpend } from './format.ts';
import { runOutcomeOf, runReasonOf, type RunOutcome, type RunReason } from './outcome.ts';
import { configuredEffort, readRequestRecord, type CallEfforts, type WorkloadContext } from './request-record.ts';
import { isCall, traceOf, type Trace } from './trace.ts';
import { isDownloadable, type TranscriptSource } from './transcript.ts';
import { anchorId, toolCallAnchor, widgetRows, type WidgetRow } from './transcript-entries.ts';

export type Cost = Pick<RunRecord, 'costStatus' | 'costUsd' | 'costEstimated' | 'unconfirmedEstimateUsd'>;

export interface Downloads {
  transcript: boolean;
  rawEvents: boolean;
  requestRecord: boolean;
}

export interface RunPageReason extends RunReason {
  toolCall?: { href: string; label: string };
}

export interface ListPriceTotal {
  usd: number;
  partial: boolean;
}

export interface LimitUse {
  used: number;
  limit: number;
}

export interface RecentActivity {
  rows: WidgetRow[];
  failed: boolean;
}

const ACTIVITY_LIMIT = 50;

export interface RunPage {
  run: RunRecord;
  ticketTitle: TicketTitle | null;
  activity: RecentActivity;
  context: WorkloadContext;
  generations: GenerationRecord[];
  pullRequest: PullRequestRecord | null;
  workload: RunPullRequestWorkload | null;
  dispatch: DispatchRecord | null;
  skillLoads: RunSkillLoad[];
  downloads: Downloads;
  config: RunFingerprint | null;
  figures: RunFigures | null;
  diagnoses: DiagnosisRecord[];
  diagnosisOf: DiagnosisRecord | null;
  outcome: RunOutcome | null;
  live: boolean;
  reason: RunPageReason | null;
  trace: Trace;
  effort: string;
  providers: string[] | 'pending' | null;
  unbillable: boolean;
  listPriceTotal: ListPriceTotal | null;
  stoppedNote: string | null;
  budgetUse: LimitUse | null;
  timeoutUse: LimitUse | null;
}

export const isSettled = (run: Pick<RunRecord, 'endTime' | 'costStatus'>): boolean =>
  run.endTime !== null && run.costStatus !== 'pending';

export const isRunPageSettled = (run: Pick<RunRecord, 'endTime' | 'costStatus'>, outcome: RunOutcome | null): boolean =>
  isSettled(run) && outcome?.state !== 'running';

const sentEfforts = (calls: GenerationRecord[], efforts: CallEfforts): (string | undefined)[] => {
  const seen = new Map<string | null, number>();
  return calls.map(({ subagent }) => {
    const index = seen.get(subagent) ?? 0;
    seen.set(subagent, index + 1);
    return efforts.get(subagent)?.[index];
  });
};

const summaryEffort = (run: RunRecord, sent: (string | undefined)[]): string =>
  sent.some((effort) => effort !== undefined && effort !== configuredEffort(run))
    ? 'varied'
    : configuredEffort(run);

const providersOf = (run: RunRecord, generations: GenerationRecord[]): string[] | 'pending' | null => {
  if (run.costStatus === 'subscription') return ['anthropic'];
  const providers = [...new Set(generations.flatMap(({ provider }) => (provider === null ? [] : [provider])))];
  if (providers.length > 0) return providers;
  const settling =
    run.costStatus === 'pending' ||
    generations.some(({ billedCostUsd, givenUpAt }) => billedCostUsd === null && givenUpAt === null);
  return settling ? 'pending' : null;
};

const listPriceTotalOf = (run: RunRecord, generations: GenerationRecord[]): ListPriceTotal | null => {
  if (run.costStatus !== 'subscription') return null;
  const priced = generations.flatMap(({ listPriceEquivalentUsd }) =>
    listPriceEquivalentUsd === null ? [] : [listPriceEquivalentUsd],
  );
  if (priced.length === 0) return null;
  return { usd: priced.reduce((sum, usd) => sum + usd, 0), partial: priced.length < generations.length };
};

const stoppedNoteOf = (run: RunRecord): string | null => {
  if (run.status !== 'exceeded' || run.endTime === null) return null;
  if (run.exceededLimit === 'budget' && run.maxCostUsd !== null) {
    return `Stopped at ${formatSpend(run.costUsd)} of a ${formatBudget(run.maxCostUsd)} budget`;
  }
  if (run.exceededLimit === 'timeout' && run.timeoutSeconds !== null) {
    const stoppedAfter = (Date.parse(run.endTime) - Date.parse(run.harnessStartTime ?? run.startTime)) / 1000;
    return `Stopped after ${formatSpan(stoppedAfter)} of a ${formatSpan(run.timeoutSeconds)} timeout`;
  }
  return null;
};

const budgetUseOf = (store: Store, run: RunRecord): LimitUse | null => {
  if (run.maxCostUsd === null) return null;
  const used = run.costStatus === 'subscription' ? store.runs.workloadSpend(run.id).costUsd : run.costUsd + run.unconfirmedEstimateUsd;
  return { used, limit: run.maxCostUsd };
};

const timeoutUseOf = ({ startTime, harnessStartTime, endTime, timeoutSeconds }: RunRecord, at: Date): LimitUse | null => {
  if (timeoutSeconds === null) return null;
  const ended = endTime === null ? at.getTime() : Date.parse(endTime);
  return { used: Math.max(0, (ended - Date.parse(harnessStartTime ?? startTime)) / 1000), limit: timeoutSeconds };
};

export const transcriptTurnHref = (runId: string, turn: number): string =>
  `/runs/${encodeURIComponent(runId)}/transcript#event-${turn - 1}`;

const withInFlightCall = (runId: string, reason: RunReason | null, events: HarnessEvent[]): RunPageReason | null => {
  const death = events.findLast((event) => event.type === 'result')?.signalDeath;
  if (reason === null || death?.toolCallId == null) return reason;
  const anchor = toolCallAnchor(events, death.toolCallId);
  if (anchor === null) return reason;
  const name = events.find((event) => event.type === 'tool_call' && event.id === death.toolCallId);
  return {
    ...reason,
    toolCall: {
      href: `/runs/${encodeURIComponent(runId)}/transcript#${anchorId(anchor)}`,
      label: name?.type === 'tool_call' ? `${name.name} ${death.toolCallId}` : death.toolCallId,
    },
  };
};

const recentActivityOf = (events: HarnessEvent[]): RecentActivity => {
  const rows = widgetRows(events);
  return { rows: rows.toReversed().slice(0, ACTIVITY_LIMIT), failed: rows.some((row) => row.failed) };
};

export const readRunPage = (store: Store, transcripts: TranscriptSource, run: RunRecord, at: Date): RunPage => {
  const now = at.toISOString();
  const events = run.transcriptRef === null ? [] : transcripts.read(run.transcriptRef);
  const { context, efforts } = readRequestRecord((visit) => transcripts.scanRecords(requestRecordRef(run.id), visit));
  const generations = store.runs.listGenerations(run.id);
  const workload = store.workloads.pullRequestWorkloadOfRun(run.id, now);
  const dispatch = store.workloads.dispatchOfRun(run.id, now);
  const outcome = runOutcomeOf(workload?.workload, dispatch ?? undefined);
  const downloadable = (ref: string | null): boolean => isDownloadable(transcripts, ref);
  return {
    run,
    ticketTitle: store.workloads.ticketTitleOfRun(run.id),
    activity: recentActivityOf(events),
    context,
    generations,
    pullRequest: store.workloads.pullRequestOfRun(run.id),
    workload,
    dispatch,
    skillLoads: store.runs.listSkillLoads(run.id),
    downloads: {
      transcript: downloadable(run.transcriptRef),
      rawEvents: downloadable(rawEventsRef(run.id)),
      requestRecord: downloadable(requestRecordRef(run.id)),
    },
    config: store.runs.getFingerprint(run.id),
    figures: store.runs.figuresOfRun(run.id),
    diagnoses: store.diagnoses.diagnosesOf(run.id, now),
    diagnosisOf: store.diagnoses.diagnosisOfRun(run.id, now),
    outcome,
    live: !isRunPageSettled(run, outcome),
    reason: withInFlightCall(run.id, runReasonOf(run, outcome), events),
    trace: traceOf(events, generations, run.costStatus === 'subscription', run.endTime === null ? at.getTime() : null),
    effort: summaryEffort(run, sentEfforts(generations.filter(isCall), efforts)),
    providers: providersOf(run, generations),
    unbillable: generations.some(hasUnbillableId),
    listPriceTotal: listPriceTotalOf(run, generations),
    stoppedNote: stoppedNoteOf(run),
    budgetUse: budgetUseOf(store, run),
    timeoutUse: timeoutUseOf(run, at),
  };
};
