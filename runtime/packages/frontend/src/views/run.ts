import { html, raw } from 'hono/html';
import { hasUnbillableId, isGithubUrl, type RunFingerprint, type GenerationKind, type GenerationRecord, type HarnessEvent, type DispatchRecord, type DiagnosisRecord, DIAGNOSIS_CATEGORY_LABELS, type PullRequestRecord, type RunPullRequestWorkload, type RunCounters, type RunFigures, type RunRecord, type RunSkillLoad, type SkillCoverage, type Ticket, type TicketTitle } from '@forge/shared';
import type { HtmlEscapedString } from 'hono/utils/html';
import { cacheHitRate, formatBudget, formatCost, formatCpusBusy, formatMemory, formatSpan, formatSpend, formatStepDuration, formatTime, formatTokens } from '../format.ts';
import { isCall, traceOf } from '../trace.ts';
import { renderTrace } from './trace.ts';
import { summarizeSkillLoads, type SkillSummary } from '../skills.ts';
import type { CallEfforts, RequestRecordView, ToolDefinition, WorkloadContext } from '../request-record.ts';
import { CALLOUT, type Rendered, NOT_RECORDED, PARTIAL_BADGE, PENDING, BADGE, SUBSCRIPTION_BADGE, ESTIMATED_BADGE, ROW, TD, NUMERIC, NUMERIC_WRAPPING, SECTION_TITLE, CARD, TABLE, TH, type Cost, configuredEffort, BLOCK, DISCLOSURE, LABEL, PROSE, STACK, INLINE_DISCLOSURE, CODE, externalLink, PILL, PULL_REQUEST_TONE, LINK, renderAttemptsLink, renderCohortLink, SHORT_SHA_LENGTH, type Display, PAGE_TITLE, renderRunLead, renderReasonBlock, renderTimestamp, renderDuration, renderRunCost, renderCacheHitRate, layout, renderTile, SUMMARY_FIGURE, renderTicketSpecLine, renderOutcome, type RunPageReason } from './shared.ts';
import { runOutcomeOf, runReasonOf, type RunOutcome, type RunReason } from '../outcome.ts';
import { renderWorkloadCell } from './workload-cell.ts';
import { renderWidget } from './widget.ts';
import { anchorId, toolCallAnchor } from './transcript.ts';

export const isSettled = (run: Pick<RunRecord, 'endTime' | 'costStatus'>): boolean =>
  run.endTime !== null && run.costStatus !== 'pending';

export const isRunPageSettled = (run: Pick<RunRecord, 'endTime' | 'costStatus'>, outcome: RunOutcome | null): boolean =>
  isSettled(run) && outcome?.state !== 'running';

const WARNING_CALLOUT = `${CALLOUT} bg-warning-soft text-warning`;

const renderClock = (iso: string, timeZone: string): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<time datetime="${iso}" title="${iso}">${formatTime(iso, timeZone)}</time>`;

const renderCache = (run: RunRecord): Rendered =>
  run.cacheReadTokens === null || run.cacheWriteTokens === null
    ? NOT_RECORDED
    : html`${formatTokens(run.cacheReadTokens)} read / ${formatTokens(run.cacheWriteTokens)} write`;

const renderListPriceTotal = (run: RunRecord, generations: GenerationRecord[]): Rendered => {
  if (run.costStatus !== 'subscription') return '';
  const priced = generations.flatMap(({ listPriceEquivalentUsd }) =>
    listPriceEquivalentUsd === null ? [] : [listPriceEquivalentUsd],
  );
  if (priced.length === 0) return '';
  const total = priced.reduce((sum, usd) => sum + usd, 0);
  return html`<span data-list-price-equivalent title="What this workload would have cost at the model's list price. Not billed.">${formatCost(total)} list price${priced.length < generations.length ? html`<wbr>${PARTIAL_BADGE}` : ''}</span>`;
};

const renderListPriceEquivalent = (run: RunRecord, generations: GenerationRecord[]): Rendered => {
  const total = renderListPriceTotal(run, generations);
  return total === ''
    ? ''
    : html`<dt class="${META_TERM}">List-price equivalent</dt>
      <dd class="${META_VALUE}">${total}</dd>`;
};

const renderProviders = (run: RunRecord, generations: GenerationRecord[]): Rendered => {
  if (run.costStatus === 'subscription') return html`anthropic`;
  const providers = [
    ...new Set(generations.flatMap(({ provider }) => (provider === null ? [] : [provider]))),
  ];
  if (providers.length > 0) {
    return html`${providers.join(', ')}`;
  }
  const settling =
    run.costStatus === 'pending' ||
    generations.some(({ billedCostUsd, givenUpAt }) => billedCostUsd === null && givenUpAt === null);
  return settling ? html`<span class="${PENDING}">pending</span>` : NOT_RECORDED;
};

const sentEfforts = (calls: GenerationRecord[], efforts: CallEfforts): (string | undefined)[] => {
  const seen = new Map<string | null, number>();
  return calls.map(({ subagent }) => {
    const index = seen.get(subagent) ?? 0;
    seen.set(subagent, index + 1);
    return efforts.get(subagent)?.[index];
  });
};

const summaryEffort = (run: Pick<RunRecord, 'reasoningEffort'>, sent: (string | undefined)[]): string =>
  sent.some((effort) => effort !== undefined && effort !== configuredEffort(run))
    ? 'varied'
    : configuredEffort(run);

const renderUnbillableIds = (run: RunRecord, generations: GenerationRecord[]): Rendered =>
  run.costStatus !== 'subscription' && generations.some(hasUnbillableId)
    ? html`<p class="${WARNING_CALLOUT} mb-4" data-unbillable-ids>The harness returned ids that cannot be billed: some generations carry ids that are not OpenRouter generation ids, so their cost is unconfirmed.</p>`
    : '';

const renderUnrecognizedModel = (run: RunRecord): Rendered =>
  run.unrecognizedModel === null
    ? ''
    : html`<p class="${WARNING_CALLOUT} mb-4" data-unrecognized-model>The pinned Claude Code does not recognize the model ${run.unrecognizedModel}, so this run may have had a smaller context window and output limit.</p>`;

const renderExceeded = (run: RunRecord): Rendered => {
  if (run.status !== 'exceeded' || run.endTime === null) return '';
  if (run.exceededLimit === 'budget' && run.maxCostUsd !== null) {
    return html`<p class="${WARNING_CALLOUT} mb-4" data-exceeded>Stopped at ${formatSpend(run.costUsd)} of a ${formatBudget(run.maxCostUsd)} budget</p>`;
  }
  if (run.exceededLimit === 'timeout' && run.timeoutSeconds !== null) {
    const stoppedAfter = (Date.parse(run.endTime) - Date.parse(run.harnessStartTime ?? run.startTime)) / 1000;
    return html`<p class="${WARNING_CALLOUT} mb-4" data-exceeded>Stopped after ${formatSpan(stoppedAfter)} of a ${formatSpan(run.timeoutSeconds)} timeout</p>`;
  }
  return '';
};

const META_TERM = 'text-muted';

const META_VALUE = 'm-0 min-w-0 break-words tabular-nums';

export interface Downloads {
  transcript: boolean;
  rawEvents: boolean;
  requestRecord: boolean;
}

const DOWNLOADS: { key: keyof Downloads; path: string; label: string }[] = [
  { key: 'transcript', path: 'transcript.jsonl', label: 'Transcript' },
  { key: 'rawEvents', path: 'raw-events', label: 'Raw events' },
  { key: 'requestRecord', path: 'request-record', label: 'Request record' },
];

const CONTEXT_BODY = 'rounded-b-[7px] border-t border-line bg-bg p-4 pt-3';

const renderSystemPrompt = (systemPrompt: string | null): Rendered =>
  systemPrompt === null
    ? ''
    : html`<details class="${BLOCK} border-line" data-system-prompt>
        <summary class="${DISCLOSURE}"><span class="${SECTION_TITLE}">System prompt</span></summary>
        <div class="${CONTEXT_BODY}"><pre class="${PROSE} text-[0.9rem]">${systemPrompt}</pre></div>
      </details>`;

const renderToolDefinition = ({ name, description, parameters }: ToolDefinition): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<li class="${STACK} gap-1.5 border-t border-line pt-3 first:border-t-0 first:pt-0" data-tool>
    <code class="font-mono text-[0.85rem] font-semibold" data-tool-name>${name}</code>
    ${description === '' ? '' : html`<pre class="${PROSE} text-[0.9rem]">${description}</pre>`}
    ${parameters === null
      ? ''
      : html`<details>
          <summary class="${INLINE_DISCLOSURE} inline-flex font-semibold">Parameters</summary>
          <pre class="${CODE} mt-1.5">${JSON.stringify(parameters, null, 2)}</pre>
        </details>`}
  </li>`;

const renderTools = (tools: ToolDefinition[] | null): Rendered =>
  tools === null
    ? ''
    : html`<details class="${BLOCK} border-line" data-tools>
        <summary class="${DISCLOSURE}"><span class="${SECTION_TITLE}">Tools</span><span class="${SUMMARY_FIGURE}" data-tool-count>${tools.length}</span></summary>
        <ul class="m-0 ${STACK} list-none ${CONTEXT_BODY}">${tools.map(renderToolDefinition)}</ul>
      </details>`;

const renderContext = ({ systemPrompt, tools }: WorkloadContext): Rendered =>
  systemPrompt === null && tools === null
    ? ''
    : html`<div class="${STACK} mb-4" data-context>${renderSystemPrompt(systemPrompt)}${renderTools(tools)}</div>`;

const renderPullRequestValue = (pullRequest: PullRequestRecord): Rendered =>
  html`<span class="${META_VALUE} flex flex-wrap items-baseline gap-x-3 gap-y-1" data-pull-request>${isGithubUrl(pullRequest.url)
    ? externalLink(pullRequest.url, `#${pullRequest.number}`)
    : html`#${pullRequest.number}`}<span class="${PILL} ${PULL_REQUEST_TONE[pullRequest.state]}" data-pull-request-state="${pullRequest.state}">${pullRequest.state}</span>${pullRequest.rework === null
    ? ''
    : html`<span class="text-[0.9rem] text-muted">rework ${pullRequest.rework}</span>`}</span>`;

const renderPullRequestWorkload = (runWorkload: RunPullRequestWorkload | null): Rendered => {
  if (runWorkload === null) return '';
  const { kind, workload } = runWorkload;
  const [term, attribute] = kind === 'revision' ? ['Revises', 'data-revised-pull-request'] : ['Conflict resolution of', 'data-resolved-pull-request'];
  return html`<dt class="${META_TERM}">${term}</dt>
      <dd class="${META_VALUE} flex flex-wrap items-baseline gap-x-3 gap-y-1" ${raw(attribute)}><span class="text-muted">${workload.repository}</span>${isGithubUrl(workload.url)
        ? externalLink(workload.url, `#${workload.number}`)
        : html`#${workload.number}`}${renderOutcome(workload.state)}</dd>`;
};

const skillWhere = ({ prompt, parent, subagents }: SkillSummary): string =>
  [
    ...(prompt ? ['prompt'] : []),
    ...(parent ? ['parent'] : []),
    ...(subagents === 0 ? [] : [`${subagents} ${subagents === 1 ? 'subagent' : 'subagents'}`]),
  ].join(', ');

const renderPartialCoverage = ({ coveredLines, totalLines }: SkillCoverage): Rendered =>
  html`<span class="rounded bg-warning-soft px-1.5 py-0.5 text-xs font-semibold text-warning" data-skill-partial title="This load read ${coveredLines} of the skill file's ${totalLines} lines">partial · ${coveredLines}/${totalLines}</span>`;

const renderSkills = (loads: RunSkillLoad[]): Rendered => {
  const skills = summarizeSkillLoads(loads);
  if (skills.length === 0) return '';
  return html`<dt class="${META_TERM}">Skills</dt>
      <dd class="${META_VALUE}"><ul class="m-0 flex list-none flex-col gap-1 p-0" data-skills>${skills.map(
        (summary) =>
          html`<li class="flex flex-wrap items-baseline gap-x-3" data-skill="${summary.skill}"><code class="font-mono text-[0.85rem] font-semibold">${summary.skill}</code><span class="text-muted" data-skill-where>${skillWhere(summary)}</span>${summary.partial.map(renderPartialCoverage)}</li>`,
      )}</ul></dd>`;
};

const renderDownloads = (run: RunRecord, downloads: Downloads): Rendered => {
  const offered = DOWNLOADS.filter(({ key }) => downloads[key]);
  if (offered.length === 0) return '';
  return html`<dt class="${META_TERM}">Downloads</dt>
      <dd class="${META_VALUE} flex flex-wrap gap-x-4 gap-y-1">${offered.map(
        ({ path, label }) =>
          html`<a href="/runs/${encodeURIComponent(run.id)}/${path}" download class="${LINK}" data-download="${path}">${label}</a>`,
      )}</dd>`;
};

const COUNTER_ROWS = [
  { key: 'toolCalls', label: 'Tool calls', attribute: 'data-tool-calls' },
  { key: 'failedToolResults', label: 'Failed tool results', attribute: 'data-failed-tool-results' },
  { key: 'retries', label: 'Retries', attribute: 'data-retries' },
  { key: 'compactions', label: 'Compactions', attribute: 'data-compactions' },
] as const;

const renderCounters = (counters: RunCounters | null): Rendered =>
  counters === null
    ? ''
    : html`${COUNTER_ROWS.map(
        ({ key, label, attribute }) =>
          html`<dt class="${META_TERM}">${label}</dt>
      <dd class="${META_VALUE}" ${raw(attribute)}>${counters[key]}</dd>`,
      )}`;

const renderConfig = (config: RunFingerprint | null): Rendered =>
  html`<dt class="${META_TERM}">Config</dt>
    <dd class="${META_VALUE}" data-cohort>${renderCohortLink(config?.hash ?? null, config?.fingerprint ?? null)}</dd>
    ${config === null
      ? ''
      : html`<dt class="${META_TERM}">Forge</dt>
        <dd class="${META_VALUE} tabular-nums" data-forge-sha>${config.forgeGitSha === null
          ? html`<span class="text-muted">unknown</span>`
          : html`<span title="${config.forgeGitSha}">${config.forgeGitSha.slice(0, SHORT_SHA_LENGTH)}</span>`}</dd>`}`;

const cpusBusy = (run: RunRecord, { cpuTimeUsec }: RunFigures): number | null => {
  const measuredUntil = run.endTime ?? run.aliveAt;
  const milliseconds = measuredUntil === null ? 0 : Date.parse(measuredUntil) - Date.parse(run.startTime);
  return milliseconds > 0 ? cpuTimeUsec / 1000 / milliseconds : null;
};

const renderFigureTiles = (run: RunRecord, figures: RunFigures | null): Rendered => {
  const absent = run.endTime === null ? html`<span class="${PENDING}">pending</span>` : NOT_RECORDED;
  const average = figures === null ? null : cpusBusy(run, figures);
  return html`${renderTile('peak-memory', 'Peak memory', figures === null ? absent : html`${formatMemory(figures.peakMemoryBytes)}`)}
    ${renderTile('cpus-busy', 'CPUs busy', average === null ? absent : html`${formatCpusBusy(average)}`, figures === null ? '' : html`${formatStepDuration(figures.cpuTimeUsec / 1000)} CPU time`)}
    ${renderTile('killed-commands', 'Killed commands', figures === null ? absent : html`${figures.killedCommands}`, figures === null ? '' : html`out of memory`)}`;
};

const renderTiles = (
  run: RunRecord,
  generations: GenerationRecord[],
  misses: number,
  hasCalls: boolean,
  pullRequest: PullRequestRecord | null,
  figures: RunFigures | null,
): Rendered => html`<div class="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 max-sm:[&>:last-child]:col-span-2" data-tiles>
    ${renderTile('cost', 'Cost', renderRunCost(run, generations.some(hasUnbillableId)), renderListPriceTotal(run, generations))}
    ${renderTile('duration', 'Duration', html`<span data-duration>${renderDuration(run)}</span>`, run.endTime === null || run.timeoutSeconds === null ? '' : html`timeout ${formatSpan(run.timeoutSeconds)}`)}
    ${renderTile('tokens', 'Tokens', html`${formatTokens(run.inputTokens)} in`, html`${formatTokens(run.outputTokens)} out`)}
    ${renderTile('cache-hit', 'Cache hit', renderCacheHitRate(run), hasCalls ? html`${misses} ${misses === 1 ? 'miss' : 'misses'}` : '')}
    ${renderTile('tool-calls', 'Tool calls', run.counters === null ? NOT_RECORDED : html`${run.counters.toolCalls}`, run.counters === null ? '' : html`${run.counters.failedToolResults} failed`)}
    ${renderTile('pull-request', 'Pull request', pullRequest === null ? html`<span class="${PENDING}">none</span>` : renderPullRequestValue(pullRequest))}
    ${renderFigureTiles(run, figures)}
  </div>`;

const renderSummary = (run: RunRecord, effort: string, outcome: RunOutcome | null, workload: RunPullRequestWorkload | null, dispatch: DispatchRecord | null, diagnosis: boolean, worker: string | null, timeZone: string): Rendered => html`<p class="m-0 mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[0.9rem]" data-summary>
    ${renderRunLead(run.status, outcome)}
    <span data-run-ticket>${renderWorkloadCell(run.ticket, workload ?? undefined, dispatch ?? undefined, diagnosis, { beside: run.ticket === null ? '' : html` ${renderAttemptsLink(run.ticket, 'All attempts')}` })}</span>
    ${worker === null ? '' : html`<span class="break-words"><span class="text-muted">worker</span> ${worker}</span>`}
    <span class="break-words">${run.model}</span>
    <span><span class="text-muted">effort</span> <span data-summary-effort>${effort}</span></span>
    ${renderTimestamp(run.startTime, timeZone)}
  </p>`;

const renderRunDetails = (
  run: RunRecord,
  generations: GenerationRecord[],
  workload: RunPullRequestWorkload | null,
  skillLoads: RunSkillLoad[],
  downloads: Downloads,
  config: RunFingerprint | null,
): Rendered => html`<details open class="${BLOCK} mb-4 border-line" data-run-details data-collapsed-on-phone>
    <summary class="${DISCLOSURE}"><span class="${SECTION_TITLE}">Run details</span></summary>
    <dl class="m-0 grid grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-6 gap-y-2 border-t border-line px-4 py-3 text-[0.9rem]">
      <dt class="${META_TERM}">Harness</dt>
      <dd class="${META_VALUE}" data-harness>${run.harness}</dd>
      ${renderConfig(config)}
      <dt class="${META_TERM}">Providers</dt>
      <dd class="${META_VALUE}">${renderProviders(run, generations)}</dd>
      <dt class="${META_TERM}">Cache</dt>
      <dd class="${META_VALUE}">${renderCache(run)}</dd>
      ${renderListPriceEquivalent(run, generations)}
      ${renderCounters(run.counters)}
      ${renderSkills(skillLoads)}
      ${renderPullRequestWorkload(workload)}
      ${renderDownloads(run, downloads)}
    </dl>
  </details>`;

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

const transcriptTurnHref = (runId: string, turn: number): string =>
  `/runs/${encodeURIComponent(runId)}/transcript#event-${turn - 1}`;

const renderEarlierDiagnosis = (diagnosis: DiagnosisRecord, timeZone: string): Rendered =>
  html`<li data-earlier-diagnosis><a href="/runs/${encodeURIComponent(diagnosis.runId)}" class="${LINK}">${renderClock(diagnosis.startedAt, timeZone)}</a> <span class="text-muted">${diagnosis.verdict === null ? diagnosis.state : DIAGNOSIS_CATEGORY_LABELS[diagnosis.verdict.category]}</span></li>`;

const renderDiagnosis = (run: RunRecord, diagnoses: DiagnosisRecord[], timeZone: string): Rendered => {
  const [latest, ...earlier] = diagnoses;
  if (latest === undefined) return '';
  const verdict = latest.verdict;
  const body =
    latest.state === 'running'
      ? html`<p class="m-0 text-muted" data-diagnosis-running>Diagnosing this run.</p>`
      : verdict === null
        ? html`<p class="m-0 text-error" data-diagnosis-failure>Its diagnosis failed${latest.detail === null ? '' : html`: ${latest.detail}`}</p>`
        : html`<p class="m-0"><span class="${PILL} bg-raised text-fg" data-diagnosis-category="${verdict.category}">${DIAGNOSIS_CATEGORY_LABELS[verdict.category]}</span></p>
          <ul class="m-0 flex list-none flex-col gap-1 p-0" data-diagnosis-evidence-list>${verdict.evidence.map(
            ({ turn, note }) =>
              html`<li><a href="${transcriptTurnHref(run.id, turn)}" class="${LINK}" data-diagnosis-evidence>Turn ${turn}</a> <span>${note}</span></li>`,
          )}</ul>
          <p class="m-0"><span class="${LABEL}">Suggested fix</span> <span data-diagnosis-fix>${verdict.suggestedFix}</span></p>`;
  return html`<section class="${CARD} mt-3 flex flex-col gap-2 px-4 py-3" data-diagnosis data-diagnosis-state="${latest.state}">
    <h2 class="${SECTION_TITLE} m-0">Diagnosis <a href="/runs/${encodeURIComponent(latest.runId)}" class="${LINK} text-[0.85rem] font-normal">workload</a></h2>
    ${body}
    ${earlier.length === 0 ? '' : html`<details class="text-[0.85rem]"><summary class="${DISCLOSURE} text-muted">Earlier diagnoses</summary><ul class="m-0 mt-2 flex list-none flex-col gap-1 p-0">${earlier.map((diagnosis) => renderEarlierDiagnosis(diagnosis, timeZone))}</ul></details>`}
  </section>`;
};

const renderDiagnosisOf = (diagnosisOf: DiagnosisRecord | null): Rendered =>
  diagnosisOf === null
    ? ''
    : html`<p class="m-0 mt-2 text-[0.9rem]">Diagnosis of <a href="/runs/${encodeURIComponent(diagnosisOf.failedRunId)}" class="${LINK}" data-diagnosis-of>${diagnosisOf.failedRunId}</a></p>`;

export const renderDetail = (
  run: RunRecord,
  ticketTitle: TicketTitle | null,
  events: HarnessEvent[],
  { context, efforts: recordedEfforts }: RequestRecordView,
  generations: GenerationRecord[],
  pullRequest: PullRequestRecord | null,
  workload: RunPullRequestWorkload | null,
  dispatch: DispatchRecord | null,
  skillLoads: RunSkillLoad[],
  downloads: Downloads,
  config: RunFingerprint | null,
  figures: RunFigures | null,
  diagnoses: DiagnosisRecord[],
  diagnosisOf: DiagnosisRecord | null,
  display: Display,
  now: number,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const running = run.endTime === null;
  const stopped = renderExceeded(run);
  const outcome = runOutcomeOf(workload?.workload, dispatch ?? undefined);
  const live = !isRunPageSettled(run, outcome);
  const reason = withInFlightCall(run.id, runReasonOf(run, outcome), events);
  const subscription = run.costStatus === 'subscription';
  const trace = traceOf(events, generations, subscription, running ? now : null);
  const efforts = sentEfforts(generations.filter(isCall), recordedEfforts);
  const heading = ticketTitle?.title ?? run.worker;
  const body = html`<div class="flex flex-col gap-2 lg:grid lg:gap-x-6 lg:h-full lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[auto_minmax(0,1fr)]">
      <header class="min-w-0 lg:col-span-2" data-run-head>
        <p class="m-0 mb-4 text-[0.9rem]"><a href="/workloads" class="${LINK}">&larr; Workloads</a></p>
        <h1 class="${PAGE_TITLE} break-words">${heading}</h1>
        ${ticketTitle === null ? '' : renderTicketSpecLine(ticketTitle)}
        ${renderSummary(run, summaryEffort(run, efforts), outcome, workload, dispatch, diagnosisOf !== null, ticketTitle === null ? null : run.worker, display.timeZone)}
        ${reason === null ? '' : renderReasonBlock(reason)}
        ${renderDiagnosisOf(diagnosisOf)}
        ${renderDiagnosis(run, diagnoses, display.timeZone)}
      </header>
      <div class="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-2" data-figures>
        ${renderTiles(run, generations, trace.misses, trace.calls > 0, pullRequest, figures)}
        ${stopped}
        ${renderUnbillableIds(run, generations)}
        ${renderUnrecognizedModel(run)}
        ${renderRunDetails(run, generations, workload, skillLoads, downloads, config)}
        ${renderContext(context)}
        ${renderTrace(trace, subscription, run.id, running)}
      </div>
      <div class="min-w-0 lg:min-h-0">${renderWidget(run, events, display.timeZone)}</div>
    </div>`;
  return layout(heading, null, live, display, body, 'desktop');
};
