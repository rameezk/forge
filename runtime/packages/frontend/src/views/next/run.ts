import { html, raw } from 'hono/html';
import { cohortHref, cohortLabel, DIAGNOSIS_CATEGORY_LABELS, isGithubUrl, ticketPath, type DiagnosisRecord, type DispatchState, type TicketTitle, type PullRequestRecord, type PullRequestState, type RunRecord, type RunStatus, type RunPullRequestWorkload, type RunSkillLoad } from '@forge/shared';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { NextDisplay } from '../../display.ts';
import { averageCpusBusy, cacheHitRate, capitalised, firstLine, formatBudget, formatCacheTokens, formatCost, formatCpusBusy, formatDuration, formatElapsed, formatMemory, formatSpan, SHORT_SHA_LENGTH, formatSpend, formatStarted, formatStepDuration, formatTime, formatTokens } from '../../format.ts';
import { renderMarkdown } from '../../markdown.ts';
import type { ToolDefinition } from '../../request-record.ts';
import { runStateOf, statusBesideOutcome } from '../../outcome.ts';
import { transcriptTurnHref, type LimitUse, type RunPage, type RunPageReason } from '../../run-page.ts';
import { COUNTER_ROWS, DOWNLOADS, PULL_REQUEST_WORKLOAD_TERMS, partialSkillLabel, partialSkillTitle, skillWhere, ESTIMATED_TITLE, LIST_PRICE_TITLE, OUTCOME_TITLE, PARTIAL_TITLE, PENDING_TITLE, STATUS_TITLE, SUBSCRIPTION_TITLE, UNBILLABLE_IDS_WARNING, UNBILLABLE_TITLE, UNCONFIRMED_ESTIMATE_TITLE, UNCONFIRMED_TITLE, unrecognizedModelWarning } from '../../run-wording.ts';
import { summarizeSkillLoads } from '../../skills.ts';
import { traceViewOf } from '../../trace-view.ts';
import { workloadKindOf } from '../../workload-kind.ts';
import { renderRecentActivity } from './activity.ts';
import { ANVIL_ICON, CROSS_ICON, TICK_ICON } from './icons.ts';
import { nextLayout } from './layout.ts';
import { renderTrace } from './trace.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const runHref = (runId: string): string => `/next/runs/${encodeURIComponent(runId)}`;

const LINK = 'rounded-sm text-fg underline decoration-line-strong underline-offset-3 hover:decoration-fg';

const CHIP = 'inline-flex shrink-0 items-center rounded-full bg-raised px-2 py-0.5 text-xs font-semibold';

const STATUS_TEXT: Record<RunStatus, string> = {
  success: 'text-landed',
  error: 'text-problem',
  running: 'text-forge',
  interrupted: 'text-held',
  exceeded: 'text-held',
};

const OUTCOME_TEXT: Record<DispatchState, string> = {
  running: 'text-forge',
  done: 'text-landed',
  failed: 'text-problem',
};

const withArticle = (amount: string): string => `${/^\$?(8|1[18](?!\d))/.test(amount) ? 'an' : 'a'} ${amount}`;

const STATE_MARK: Record<DispatchState, Html> = { running: ANVIL_ICON, done: TICK_ICON, failed: CROSS_ICON };

interface Lead {
  tone: string;
  mark: Html;
  word: Html;
  beside: Html | '';
}

const renderLead = ({ run, outcome }: RunPage): Lead => {
  if (outcome === null) {
    const tone = STATUS_TEXT[run.status];
    return {
      tone,
      mark: STATE_MARK[runStateOf(run.status, null)],
      word: html`<strong class="${tone}" data-status="${run.status}" title="${STATUS_TITLE[run.status]}">${capitalised(run.status)}</strong>:`,
      beside: '',
    };
  }
  const tone = OUTCOME_TEXT[outcome.state];
  const beside = statusBesideOutcome(run.status);
  return {
    tone,
    mark: STATE_MARK[outcome.state],
    word: html`<strong class="${tone}" data-outcome="${outcome.state}" title="${OUTCOME_TITLE[outcome.state]}">${capitalised(outcome.state)}</strong>`,
    beside: beside === null ? '' : html` <span class="${CHIP} ${STATUS_TEXT[run.status]}" data-status="${run.status}" title="${STATUS_TITLE[run.status]}">${beside}</span>`,
  };
};

const renderRanFor = ({ startTime, endTime, harnessStartTime }: RunRecord, now: number): Html => {
  if (endTime !== null) return html`after <span data-ran-for>${formatDuration(startTime, endTime)}</span>`;
  const since = harnessStartTime ?? startTime;
  return html`for <span data-ran-for data-elapsed-since="${since}">${formatElapsed(now - Date.parse(since))}</span>`;
};

const renderReason = ({ label, detail, stopped, toolCall }: RunPageReason): Html => {
  const tone = stopped ? 'text-held' : 'text-problem';
  const named = label === null ? '' : html`<span class="font-bold ${tone}">${label}</span>`;
  if (detail === null) return html`<p class="m-0 mt-1.5" data-reason><span data-reason-summary>${named}</span></p>`;
  const line = firstLine(detail);
  return html`<details class="group mt-1.5 min-w-0" data-reason>
    <summary data-reason-summary class="cursor-pointer list-none truncate rounded-sm [&::-webkit-details-marker]:hidden before:mr-2 before:inline-block before:w-3 before:text-center before:text-[0.65rem] before:text-muted before:content-['▶'] group-open:before:rotate-90">${named}${label === null ? line : html`<span class="group-open:hidden">: ${line}</span>`}</summary>
    <div class="pt-2 pl-5"><div class="prose prose-sm max-w-none break-words prose-run prose-pre:overflow-x-auto prose-code:before:content-none prose-code:after:content-none" data-markdown>${raw(renderMarkdown(detail))}</div>${toolCall === undefined ? '' : html`<p class="m-0 mt-2"><span class="text-muted">In flight</span> <a href="${toolCall.href}" class="${LINK}" data-signal-tool-call>${toolCall.label}</a></p>`}</div>
  </details>`;
};

const externalLink = (url: string, label: string): Html | string =>
  isGithubUrl(url) ? html`<a href="${url}" target="_blank" rel="noopener noreferrer" class="${LINK}">${label}</a>` : label;

const renderOutcomeCard = (page: RunPage, kind: string | null, now: number): Html => {
  const { run, reason } = page;
  const { ticket } = run;
  const { tone, mark, word, beside } = renderLead(page);
  return html`<section data-outcome-card aria-label="Outcome" class="flex flex-wrap items-start gap-3 rounded-xl border border-line bg-surface p-4">
    <span class="flex size-6 shrink-0 items-center justify-center ${tone}" aria-hidden="true">${mark}</span>
    <div class="min-w-0 flex-1 basis-60 break-words">
      <p class="m-0 text-[15px]/6" data-outcome-sentence>${word} a ${kind ?? 'run'} ${renderRanFor(run, now)}${run.timeoutSeconds === null ? '' : html`, with ${withArticle(formatSpan(run.timeoutSeconds))} timeout`}.${beside}</p>
      ${reason === null ? '' : renderReason(reason)}
    </div>
    ${ticket === null ? '' : html`<a href="${ticketPath(ticket.repository, ticket.number)}" data-attempts class="flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md border border-line-strong px-3 text-fg no-underline hover:bg-raised">All attempts</a>`}
  </section>`;
};

const pending = html`<span class="font-normal italic text-muted">pending</span>`;

const notRecorded = html`<span class="font-normal italic text-muted">not recorded</span>`;

const badge = (name: string, title: string): Html =>
  html`<wbr><span class="${CHIP} ${name === 'unconfirmed' ? 'text-held' : 'text-fg'}" data-badge="${name}" title="${raw(title)}">${name}</span>`;

const renderCostValue = ({ run, unbillable }: RunPage): Html => {
  if (run.costStatus === 'subscription') return badge('subscription', SUBSCRIPTION_TITLE);
  const withBudget = run.endTime === null && run.maxCostUsd !== null ? run.maxCostUsd : null;
  if (withBudget === null && run.costStatus === 'pending' && !run.costEstimated && run.costUsd === 0) return pending;
  const estimate = run.unconfirmedEstimateUsd > 0
    ? html` <wbr>+ <span data-unconfirmed-estimate title="${UNCONFIRMED_ESTIMATE_TITLE}">~${formatCost(run.unconfirmedEstimateUsd)} unconfirmed estimate</span>`
    : '';
  const billed = withBudget !== null
    ? html`<span data-spend>${formatSpend(run.costUsd)} / ${formatBudget(withBudget)}</span>`
    : estimate === '' ? formatCost(run.costUsd) : html`${formatCost(run.costUsd)} billed`;
  return html`${billed}${estimate}${run.costEstimated ? badge('estimated', ESTIMATED_TITLE) : run.costStatus === 'pending' ? badge('pending', PENDING_TITLE) : ''}${run.costStatus === 'unconfirmed' ? badge('unconfirmed', unbillable ? UNBILLABLE_TITLE : UNCONFIRMED_TITLE) : ''}`;
};

const renderListPrice = ({ listPriceTotal }: RunPage): Html | '' =>
  listPriceTotal === null
    ? ''
    : html`<span data-list-price-equivalent title="${raw(LIST_PRICE_TITLE)}">${formatCost(listPriceTotal.usd)} list price${listPriceTotal.partial ? badge('partial', PARTIAL_TITLE) : ''}</span>`;

const renderDurationValue = ({ startTime, endTime, harnessStartTime, timeoutSeconds }: RunRecord): Html =>
  endTime === null
    ? html`<span data-duration><span data-elapsed-since="${harnessStartTime ?? startTime}"${timeoutSeconds === null ? '' : html` data-elapsed-limit="${formatSpan(timeoutSeconds)}"`}>running</span></span>`
    : html`<span data-duration>${formatDuration(startTime, endTime)}</span>`;

const renderMeter = (name: string, label: string, limit: string, use: LimitUse | null): Html | '' => {
  if (use === null || use.limit <= 0) return '';
  const share = (use.used / use.limit) * 100;
  const text = `${Math.round(share)}% of ${withArticle(limit)}`;
  return html`<div data-meter="${name}" role="meter" aria-label="${label} against the ${limit}" aria-valuemin="0" aria-valuemax="${use.limit}" aria-valuenow="${Number(Math.min(use.used, use.limit).toFixed(6))}" aria-valuetext="${text}" class="h-1.5 overflow-hidden rounded-full bg-raised"><span class="block h-full rounded-full bg-forge" style="width: ${Number(Math.min(share, 100).toFixed(1))}%"></span></div>
    <span class="text-xs text-muted">${text}</span>`;
};

const renderTile = (name: string, label: string, value: Html | string, note: Html | string = '', meter: Html | '' = ''): Html =>
  html`<div class="flex min-w-0 flex-col gap-1.5 rounded-xl border border-line bg-surface px-3.5 py-3" data-tile="${name}">
    <span class="text-xs text-muted">${label}</span>
    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1 break-words text-lg font-extrabold tabular-nums" data-tile-value>${value}</div>
    ${note === '' ? '' : html`<span class="break-words text-xs text-muted">${note}</span>`}
    ${meter}
  </div>`;

const PULL_REQUEST_TEXT: Record<PullRequestState, string> = { open: 'text-fg', merged: 'text-landed', closed: 'text-held' };

const renderPullRequest = ({ url, number, state, rework }: PullRequestRecord): Html =>
  html`<span class="flex flex-wrap items-baseline gap-x-3 gap-y-1" data-pull-request>${externalLink(url, `#${number}`)}<span class="${CHIP} ${PULL_REQUEST_TEXT[state]}" data-pull-request-state="${state}">${state}</span>${rework === null ? '' : html`<span class="text-xs font-normal text-muted">rework ${rework}</span>`}</span>`;

const renderTiles = (page: RunPage): Html => {
  const { run, pullRequest, figures, trace, budgetUse, timeoutUse } = page;
  const absent = run.endTime === null ? pending : notRecorded;
  const average = figures === null ? null : averageCpusBusy(run, figures);
  const { counters, maxCostUsd, timeoutSeconds } = run;
  return html`<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 max-sm:[&>:last-child]:col-span-2" data-tiles>
    ${renderTile('cost', 'Cost', renderCostValue(page), renderListPrice(page), maxCostUsd === null ? '' : renderMeter('cost', 'Cost', `${formatBudget(maxCostUsd)} budget`, budgetUse))}
    ${renderTile('duration', 'Duration', renderDurationValue(run), run.endTime === null || timeoutSeconds === null ? '' : `timeout ${formatSpan(timeoutSeconds)}`, timeoutSeconds === null ? '' : renderMeter('duration', 'Duration', `${formatSpan(timeoutSeconds)} timeout`, timeoutUse))}
    ${renderTile('tokens', 'Tokens', `${formatTokens(run.inputTokens)} in`, `${formatTokens(run.outputTokens)} out`)}
    ${renderTile('cache-hit', 'Cache hit', cacheHitRate(run) ?? notRecorded, trace.calls > 0 ? `${trace.misses} ${trace.misses === 1 ? 'miss' : 'misses'}` : '')}
    ${renderTile('tool-calls', 'Tool calls', counters === null ? notRecorded : `${counters.toolCalls}`, counters === null ? '' : `${counters.failedToolResults} failed`)}
    ${renderTile('pull-request', 'Pull request', pullRequest === null ? html`<span class="font-normal italic text-muted">none</span>` : renderPullRequest(pullRequest))}
    ${renderTile('peak-memory', 'Peak memory', figures === null ? absent : formatMemory(figures.peakMemoryBytes))}
    ${renderTile('cpus-busy', 'CPUs busy', average === null ? absent : formatCpusBusy(average), figures === null ? '' : `${formatStepDuration(figures.cpuTimeUsec / 1000)} CPU time`)}
    ${renderTile('killed-commands', 'Killed commands', figures === null ? absent : `${figures.killedCommands}`, figures === null ? '' : 'out of memory')}
  </div>`;
};

const WARNING = 'm-0 rounded-xl border border-line bg-surface px-4 py-2.5 break-words text-held';

const warningsOf = ({ run, unbillable, stoppedNote }: RunPage): Html[] => [
  ...(stoppedNote === null ? [] : [html`<p class="${WARNING}" data-exceeded>${stoppedNote}</p>`]),
  ...(run.costStatus !== 'subscription' && unbillable ? [html`<p class="${WARNING}" data-unbillable-ids>${UNBILLABLE_IDS_WARNING}</p>`] : []),
  ...(run.unrecognizedModel === null ? [] : [html`<p class="${WARNING}" data-unrecognized-model>${unrecognizedModelWarning(run.unrecognizedModel)}</p>`]),
];

const PAGE = 'flex min-w-0 flex-col gap-4 lg:grid lg:min-h-[calc(100dvh-var(--spacing-strip)-2.5rem)] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_auto_auto_auto_minmax(18.75rem,1fr)]';

const TWO_PANES = 'min-[150rem]:grid-cols-[48.75rem_minmax(0,1fr)]';

const THREE_PANES = 'min-[150rem]:grid-cols-[48.75rem_minmax(0,1fr)_minmax(0,1.2fr)]';

const FIGURES = 'lg:col-span-2 min-[150rem]:col-span-1 min-[150rem]:col-start-1';

const SIDE = 'contents lg:max-[150rem]:col-start-1 lg:max-[150rem]:row-start-5 lg:max-[150rem]:flex lg:max-[150rem]:min-w-0 lg:max-[150rem]:flex-col lg:max-[150rem]:gap-4 lg:max-[150rem]:overflow-y-auto lg:max-[150rem]:contain-size lg:max-[150rem]:*:shrink-0';

const NOTES = 'contents min-[150rem]:col-start-1 min-[150rem]:row-start-5 min-[150rem]:flex min-[150rem]:min-w-0 min-[150rem]:flex-col min-[150rem]:gap-4 min-[150rem]:overflow-y-auto min-[150rem]:contain-size min-[150rem]:*:shrink-0';

const TRACE_PANE = 'max-[150rem]:order-1 min-[150rem]:col-start-2 min-[150rem]:row-start-2 min-[150rem]:row-end-[-1] min-[150rem]:overflow-y-auto min-[150rem]:contain-size';

const FOLD = 'group min-w-0 overflow-hidden rounded-xl border border-line bg-surface';

const MARKER = "cursor-pointer list-none rounded-sm [&::-webkit-details-marker]:hidden before:inline-block before:w-3 before:text-center before:text-[0.65rem] before:text-muted before:content-['▶']";

const renderFold = (attribute: string, title: string, body: Html, { open = false, beside = '' as Html | '' } = {}): Html =>
  html`<details ${open ? raw('open ') : ''}class="${FOLD}" ${raw(attribute)}>
    <summary class="${MARKER} flex min-h-11 items-center gap-2 px-3.5 -outline-offset-2 group-open:before:rotate-90 lg:px-4"><h2 class="m-0 text-sm font-extrabold">${title}</h2>${beside}</summary>
    ${body}
  </details>`;

const renderRow = (term: string, value: Html | string, attribute = ''): Html =>
  html`<dt class="text-muted">${term}</dt><dd class="m-0 min-w-0 break-words" ${raw(attribute)}>${value}</dd>`;

const renderProviders = ({ providers }: RunPage): Html | string =>
  providers === 'pending' ? pending : providers === null ? notRecorded : providers.join(', ');

const renderConfigRows = ({ config }: RunPage): Html => {
  const hash = config?.hash ?? null;
  const cohort = html`<a href="${cohortHref(hash)}" class="${LINK}">${cohortLabel(config?.fingerprint ?? null, hash)}</a>`;
  const sha = config === null
    ? ''
    : renderRow('Forge', config.forgeGitSha === null
        ? html`<span class="text-muted">unknown</span>`
        : html`<span title="${config.forgeGitSha}">${config.forgeGitSha.slice(0, SHORT_SHA_LENGTH)}</span>`, 'data-forge-sha');
  return html`${renderRow('Config', cohort, 'data-cohort')}${sha}`;
};

const renderSkillRow = (loads: RunSkillLoad[]): Html | '' => {
  const skills = summarizeSkillLoads(loads);
  if (skills.length === 0) return '';
  return renderRow('Skills', html`<ul class="m-0 flex list-none flex-col gap-1 p-0" data-skills>${skills.map(
    (summary) => html`<li class="flex flex-wrap items-baseline gap-x-2.5" data-skill="${summary.skill}"><code class="font-bold">${summary.skill}</code><span class="text-muted" data-skill-where>${skillWhere(summary)}</span>${summary.partial.map(
      (coverage) => html`<span class="${CHIP} text-held" data-skill-partial title="${partialSkillTitle(coverage)}">${partialSkillLabel(coverage)}</span>`,
    )}</li>`,
  )}</ul>`);
};

const renderPullRequestWorkload = (runWorkload: RunPullRequestWorkload | null): Html | '' => {
  if (runWorkload === null) return '';
  const { kind, workload: { repository, number, url, state } } = runWorkload;
  const { term, attribute } = PULL_REQUEST_WORKLOAD_TERMS[kind];
  return renderRow(term, html`<span class="flex flex-wrap items-baseline gap-x-3 gap-y-1"><span class="text-muted">${repository}</span>${externalLink(url, `#${number}`)}<span class="${CHIP} ${OUTCOME_TEXT[state]}" data-outcome="${state}" title="${OUTCOME_TITLE[state]}">${state}</span></span>`, attribute);
};

const renderDownloads = ({ run, downloads }: RunPage): Html | '' => {
  const offered = DOWNLOADS.filter(({ key }) => downloads[key]);
  if (offered.length === 0) return '';
  return renderRow('Downloads', html`<span class="flex flex-wrap gap-x-3.5 gap-y-1">${offered.map(
    ({ path, label }) => html`<a href="/runs/${encodeURIComponent(run.id)}/${path}" download class="${LINK}" data-download="${path}">${label}</a>`,
  )}</span>`);
};

const renderRunDetails = (page: RunPage): Html => {
  const { run, workload, skillLoads } = page;
  const { counters, cacheReadTokens, cacheWriteTokens } = run;
  const listPrice = renderListPrice(page);
  return renderFold('data-run-details data-collapsed-on-phone', 'Run details', html`<dl class="m-0 grid grid-cols-[minmax(6.5rem,max-content)_minmax(0,1fr)] items-baseline gap-x-3.5 gap-y-1.5 px-3.5 pt-1 pb-3.5 tabular-nums lg:px-4">
    ${renderRow('Harness', run.harness, 'data-harness')}
    ${renderConfigRows(page)}
    ${renderRow('Providers', renderProviders(page))}
    ${renderRow('Cache', cacheReadTokens === null || cacheWriteTokens === null ? notRecorded : formatCacheTokens(cacheReadTokens, cacheWriteTokens))}
    ${listPrice === '' ? '' : renderRow('List-price equivalent', listPrice)}
    ${counters === null ? '' : COUNTER_ROWS.map(({ key, label, attribute }) => renderRow(label, `${counters[key]}`, attribute))}
    ${renderSkillRow(skillLoads)}
    ${renderPullRequestWorkload(workload)}
    ${renderDownloads(page)}
  </dl>`, { open: true });
};

const PRE = 'm-0 whitespace-pre-wrap break-words font-sans';

const renderSystemPrompt = (systemPrompt: string | null): Html | '' =>
  systemPrompt === null
    ? ''
    : renderFold('data-system-prompt', 'System prompt', html`<pre class="${PRE} max-w-[92ch] px-3.5 pt-1 pb-3.5 lg:px-4">${systemPrompt}</pre>`);

const renderToolDefinition = ({ name, description, parameters }: ToolDefinition): Html =>
  html`<li class="flex min-w-0 flex-col gap-1 border-t border-line pt-3 first:border-t-0 first:pt-0" data-tool>
    <code class="font-bold break-words" data-tool-name>${name}</code>
    ${description === '' ? '' : html`<pre class="${PRE}">${description}</pre>`}
    ${parameters === null
      ? ''
      : html`<details class="group/parameters">
          <summary class="${MARKER} inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-muted group-open/parameters:before:rotate-90 lg:min-h-7">Parameters</summary>
          <pre class="${PRE} rounded-lg bg-raised px-3 py-2.5 text-xs/[18px]">${JSON.stringify(parameters, null, 2)}</pre>
        </details>`}
  </li>`;

const renderTools = (tools: ToolDefinition[] | null): Html | '' =>
  tools === null
    ? ''
    : renderFold('data-tools', 'Tools', html`<ul class="m-0 flex list-none flex-col gap-3 px-3.5 pt-1 pb-3.5 lg:px-4">${tools.map(renderToolDefinition)}</ul>`, {
        beside: html`<span class="text-muted tabular-nums" data-tool-count>${tools.length}</span>`,
      });

const renderSide = (page: RunPage, timeZone: string, trace: Html | ''): Html => {
  const { diagnosisOf } = page;
  const warnings = warningsOf(page);
  return html`<div class="${SIDE}" data-run-side>
    ${trace}
    <div class="${NOTES}" data-run-notes>
      ${warnings}
      ${diagnosisOf === null ? '' : html`<p class="m-0">Diagnosis of <a href="${runHref(diagnosisOf.failedRunId)}" class="${LINK}" data-diagnosis-of>${diagnosisOf.failedRunId}</a></p>`}
      ${renderDiagnosis(page, timeZone)}
      <div class="flex min-w-0 flex-col gap-4 max-[150rem]:order-2" data-run-more>${renderRunDetails(page)}${renderSystemPrompt(page.context.systemPrompt)}${renderTools(page.context.tools)}</div>
    </div>
  </div>`;
};

const renderSpecLine = ({ title, spec }: TicketTitle): Html | '' => {
  if (spec === null) return '';
  const label = spec.title === title ? `Spec #${spec.number}` : `Spec #${spec.number} ${spec.title}`;
  return html`<p class="m-0 mt-1 break-words text-xs text-muted" data-ticket-spec>${externalLink(spec.url, label)}</p>`;
};

const renderFact = (term: string, value: Html | string): Html =>
  html`<div class="min-w-0"><dt class="text-xs text-muted">${term}</dt><dd class="m-0 break-words font-bold">${value}</dd></div>`;

const renderFacts = (page: RunPage, kind: string | null, { timeZone }: NextDisplay): Html => {
  const { run, ticketTitle, workload, effort } = page;
  const { ticket } = run;
  const pullRequest = workload?.workload;
  const subject = ticket === null && pullRequest === undefined
    ? html`<span class="font-normal text-muted">manual</span>`
    : html`${ticket === null ? '' : html`<span class="font-normal text-muted">${ticket.repository}</span> ${externalLink(ticket.url, `#${ticket.number}`)}`} ${pullRequest === undefined ? '' : html`<span class="font-normal text-muted">${pullRequest.repository}</span> ${externalLink(pullRequest.url, `PR #${pullRequest.number}`)}`}`;
  return html`<dl class="m-0 flex flex-wrap gap-x-7 gap-y-2" data-run-facts>
    ${renderFact('Ticket', subject)}
    ${kind === null ? '' : renderFact('Kind', html`<span data-workload-kind>${kind}</span>`)}
    ${ticketTitle === null ? '' : renderFact('Worker', run.worker)}
    ${renderFact('Model', run.model)}
    ${renderFact('Effort', html`<span data-summary-effort>${effort}</span>`)}
    ${renderFact('Started', html`<time datetime="${run.startTime}" title="${run.startTime}">${formatStarted(run.startTime, timeZone)}</time>`)}
  </dl>`;
};

const renderEarlierDiagnosis = ({ runId, startedAt, verdict, state }: DiagnosisRecord, timeZone: string): Html =>
  html`<li data-earlier-diagnosis><a href="${runHref(runId)}" class="${LINK}"><time datetime="${startedAt}" title="${startedAt}">${formatTime(startedAt, timeZone)}</time></a> <span class="text-muted">${verdict === null ? state : DIAGNOSIS_CATEGORY_LABELS[verdict.category]}</span></li>`;

const renderDiagnosis = ({ run, diagnoses }: RunPage, timeZone: string): Html | '' => {
  const [latest, ...earlier] = diagnoses;
  if (latest === undefined) return '';
  const { verdict } = latest;
  const body =
    latest.state === 'running'
      ? html`<p class="m-0 text-muted" data-diagnosis-running>Diagnosing this run.</p>`
      : verdict === null
        ? html`<p class="m-0 text-problem" data-diagnosis-failure>Its diagnosis failed${latest.detail === null ? '' : html`: ${latest.detail}`}</p>`
        : html`<p class="m-0"><span class="${CHIP}" data-diagnosis-category="${verdict.category}">${DIAGNOSIS_CATEGORY_LABELS[verdict.category]}</span></p>
          <ul class="m-0 flex list-none flex-col gap-1 p-0" data-diagnosis-evidence-list>${verdict.evidence.map(
            ({ turn, note }) =>
              html`<li><a href="${transcriptTurnHref(run.id, turn)}" class="${LINK}" data-diagnosis-evidence>Turn ${turn}</a> <span>${note}</span></li>`,
          )}</ul>
          <p class="m-0"><span class="text-xs text-muted">Suggested fix</span> <span data-diagnosis-fix>${verdict.suggestedFix}</span></p>`;
  return html`<section class="flex flex-col gap-2 break-words rounded-xl border border-line bg-surface p-4" data-diagnosis data-diagnosis-state="${latest.state}">
    <h2 class="m-0 text-sm font-extrabold">Diagnosis <a href="${runHref(latest.runId)}" class="${LINK} font-normal">workload</a></h2>
    ${body}
    ${earlier.length === 0 ? '' : html`<details class="text-xs"><summary class="cursor-pointer rounded-sm text-muted">Earlier diagnoses</summary><ul class="m-0 mt-2 flex list-none flex-col gap-1 p-0">${earlier.map((diagnosis) => renderEarlierDiagnosis(diagnosis, timeZone))}</ul></details>`}
  </section>`;
};

export const nextRunPage = (page: RunPage, display: NextDisplay, now: number): Html => {
  const { run, ticketTitle, workload, dispatch, diagnosisOf } = page;
  const heading = ticketTitle?.title ?? run.worker;
  const kind = workloadKindOf(workload ?? undefined, dispatch ?? undefined, diagnosisOf !== null);
  const traced = page.trace.calls > 0;
  const trace = traced ? renderTrace(traceViewOf(page.trace, run.costStatus === 'subscription', run.id, page.live), TRACE_PANE) : '';
  const body = html`<div class="${PAGE} ${traced ? THREE_PANES : TWO_PANES}">
    <header class="min-w-0 lg:col-span-2" data-run-head>
      <p class="m-0 mb-2 text-xs"><a href="/workloads" class="${LINK}">&larr; Workloads</a></p>
      <h1 class="m-0 break-words text-xl font-extrabold tracking-tight">${heading}</h1>
      ${ticketTitle === null ? '' : renderSpecLine(ticketTitle)}
    </header>
    <div class="min-w-0 ${FIGURES}">${renderOutcomeCard(page, kind, now)}</div>
    <div class="min-w-0 ${FIGURES}">${renderFacts(page, kind, display)}</div>
    <div class="min-w-0 ${FIGURES}">${renderTiles(page)}</div>
    ${renderSide(page, display.timeZone, trace)}
    ${renderRecentActivity(run, page.activity, display.timeZone, traced)}
  </div>`;
  return nextLayout(heading, 'workloads', `/runs/${encodeURIComponent(run.id)}`, display, body);
};
