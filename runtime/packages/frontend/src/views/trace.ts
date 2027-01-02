import { html, raw } from 'hono/html';
import { formatCost } from '../format.ts';
import type { Step, StepKind, Trace } from '../trace.ts';
import { BILLED_TITLE, CACHE_MISS_NOTE, CACHE_MISS_TITLE, DETAILS_LABEL, KIND_LABELS, KIND_TITLES, kindName, MISSES_TITLE, NO_STEP_CHOSEN, RETRY_TITLE, retryLabel, STEP_LIST_PRICE_TITLE, TRANSCRIPT_LINK_TEXT, traceViewOf, UNNAMED_STEP, UNTIMED_NOTE, type TraceRow, type TraceView } from '../trace-view.ts';
import { BADGE, BLOCK, CARD, CODE, DISCLOSURE, ESTIMATED_BADGE, LABEL, LINK, NOT_RECORDED, PENDING, SECTION_TITLE, SUBSCRIPTION_BADGE, SUMMARY_FIGURE, type Rendered } from './shared.ts';

const BILLED_BADGE = html`<span class="${BADGE} ml-1.5 bg-line text-fg" data-badge="billed" title="${BILLED_TITLE}">billed</span>`;

const CACHE_MISS_BADGE = html`<span class="${BADGE} mr-1.5 bg-warning-soft text-warning" data-badge="cache-miss" title="${raw(CACHE_MISS_TITLE)}">miss</span>`;

const kindBadge = (kind: StepKind): Rendered =>
  html`<span class="${BADGE} bg-line text-fg" data-badge="${kindName(kind)}" title="${KIND_TITLES[kind]}">${KIND_LABELS[kind]}</span>`;

const retryBadge = (retries: number): Rendered =>
  retries === 0
    ? ''
    : html`<span class="${BADGE} bg-warning-soft text-warning" data-badge="retry" title="${RETRY_TITLE}">${retryLabel(retries)}</span>`;

const renderCost = ({ cost, usd, kind }: Step): Rendered => {
  if (cost === null) return kind === 'subagent' ? html`${formatCost(usd)}` : '';
  switch (cost.basis) {
    case 'billed':
      return html`${formatCost(cost.usd)}<wbr>${BILLED_BADGE}`;
    case 'estimated':
      return html`${formatCost(cost.usd)}<wbr>${ESTIMATED_BADGE}`;
    case 'list-price':
      return html`<span title="${raw(STEP_LIST_PRICE_TITLE)}">${formatCost(cost.usd)}</span>`;
    case 'subscription':
      return SUBSCRIPTION_BADGE;
    case 'pending':
      return html`<span class="${PENDING}">pending</span>`;
  }
};

const TRACK = 'block h-2 w-24 flex-none rounded-sm bg-raised';

const toneOf = (step: Step): string => (step.cacheMiss ? 'bg-warning' : step.kind === 'subagent' ? 'bg-fg' : 'bg-accent');

const OPEN_ENDED = '[mask-image:linear-gradient(to_right,black_50%,transparent)]';

const renderBar = ({ step, costShare }: TraceRow): Rendered =>
  html`<span aria-hidden="true" class="${TRACK}" data-step-track><span class="block h-2 rounded-sm ${toneOf(step)}" data-step-bar style="width: ${costShare}%"></span></span>`;

const renderTimeBar = ({ step, timeline, open }: TraceRow): Rendered => {
  if (timeline === null) return html`<span aria-hidden="true" class="${TRACK} relative" data-step-timeline></span>`;
  const { left, width } = timeline;
  return html`<span aria-hidden="true" class="${TRACK} relative" data-step-timeline><span class="absolute top-0 block h-2 min-w-0.5 rounded-sm ${toneOf(step)}${open ? ` ${OPEN_ENDED}` : ''}" data-step-time-bar style="left: ${left}%; width: ${width}%"></span></span>`;
};

const DURATION = 'shrink-0 text-right text-[0.85rem] tabular-nums text-muted w-14';

const BAR_VIEWS = '[&[data-bars=time]_[data-step-track]]:hidden [&[data-bars=cost]_[data-step-timeline]]:hidden';

const UNNAMED = html`<span class="min-w-0 truncate pr-0.5 text-[0.9rem] italic text-muted" data-step-name>${UNNAMED_STEP}</span>`;

const renderRow = (row: TraceRow, waterfall: boolean): Rendered => {
  const { step } = row;
  return html`<span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 @lg:gap-x-3"><span class="flex min-w-0 basis-full items-center gap-2 @lg:basis-0 @lg:flex-1">${step.cacheMiss ? CACHE_MISS_BADGE : ''}${kindBadge(step.kind)}${retryBadge(step.retries)}${step.name === '' ? UNNAMED : html`<span class="min-w-0 truncate text-[0.9rem]" data-step-name title="${step.name}">${step.name}</span>`}</span>${waterfall ? renderTimeBar(row) : ''}${renderBar(row)}${waterfall ? html`<span class="${DURATION}" data-step-duration>${row.duration}</span>` : ''}<span class="shrink-0 text-right text-[0.85rem] tabular-nums @lg:w-44" data-step-cost>${renderCost(step)}</span></span>`;
};

const ROW = 'flex items-start rounded py-1.5 pr-2 cursor-pointer hover:bg-raised aria-selected:bg-accent-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent';

const INDENT_REM = 1.25;

const CHEVRON_REM = 1.125;

const indent = (depth: number, leaf: boolean): string =>
  `padding-left: ${0.5 + depth * INDENT_REM + (leaf ? CHEVRON_REM : 0)}rem`;

const TOGGLE = html`<span class="mr-1.5 inline-flex h-5 w-3 shrink-0 items-center justify-center text-[0.6rem] text-muted transition-transform group-open/branch:rotate-90" aria-hidden="true" data-step-toggle>▶</span>`;

const renderStep = (row: TraceRow, waterfall: boolean): Rendered => {
  const { step, key, depth } = row;
  const attributes = html`role="treeitem" aria-level="${depth + 1}" aria-selected="false" tabindex="${key === '0' ? 0 : -1}" data-step-key="${key}" data-step-kind="${step.kind}"${step.cacheMiss ? html` data-cache-miss` : ''}${step.retries === 0 ? '' : html` data-retried`}${row.open ? html` data-step-open` : ''}`;
  const tone = step.cacheMiss ? ' bg-warning-soft' : '';
  if (row.children.length === 0) {
    return html`<li role="none"><div class="${ROW}${tone}" style="${indent(depth, true)}" data-step ${attributes}>${renderRow(row, waterfall)}</div></li>`;
  }
  return html`<li role="none"><details open class="group/branch" data-step-branch>
      <summary class="${ROW} list-none [&::-webkit-details-marker]:hidden text-fg${tone}" style="${indent(depth, false)}" aria-expanded="true" data-step ${attributes}>${TOGGLE}${renderRow(row, waterfall)}</summary>
      <ul class="m-0 list-none p-0" role="group">${row.children.map((child) => renderStep(child, waterfall))}</ul>
    </details></li>`;
};

const DETAIL_TERM = 'text-muted';

const DETAIL_VALUE = 'm-0 min-w-0 break-words tabular-nums';

const renderTokens = ({ step, detail: { tokens } }: TraceRow): Rendered => {
  if (step.generation === null) return '';
  return html`<div class="flex flex-col gap-1.5" data-detail-tokens>
      <h3 class="${LABEL}">Tokens</h3>
      ${tokens === null
        ? html`<p class="m-0 text-[0.85rem]">${NOT_RECORDED}</p>`
        : html`<dl class="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1 text-[0.85rem]">${tokens.map(
            ({ name, label, value }) => html`<dt class="${DETAIL_TERM}">${label}</dt><dd class="${DETAIL_VALUE}" data-token="${name}">${value}</dd>`,
          )}</dl>`}
      ${step.cacheMiss
        ? html`<p class="m-0 rounded bg-warning-soft px-2 py-1 text-[0.8rem] text-warning" data-detail-cache-miss>${raw(CACHE_MISS_NOTE)}</p>`
        : ''}
    </div>`;
};

const renderMetadata = ({ step, detail: { meta, costed } }: TraceRow): Rendered =>
  html`<dl class="m-0 grid grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-6 gap-y-1 text-[0.85rem]" data-detail-meta>${meta.map(
    ({ name, label, value }) => html`<dt class="${DETAIL_TERM}">${label}</dt><dd class="${DETAIL_VALUE}" data-detail-${name}>${value ?? NOT_RECORDED}</dd>`,
  )}${costed ? html`<dt class="${DETAIL_TERM}">Cost</dt><dd class="${DETAIL_VALUE}" data-detail-cost>${renderCost(step)}</dd>` : ''}</dl>`;

const renderExcerpt = ({ name, label, text, failed }: TraceRow['detail']['excerpts'][number]): Rendered =>
  html`<div class="flex flex-col gap-1.5">
      <h3 class="${LABEL}">${label}</h3>
      ${text === null
        ? html`<p class="m-0 text-[0.85rem]">${NOT_RECORDED}</p>`
        : html`<pre class="${CODE}${failed ? ' text-error' : ''}" data-detail-${name}>${text}</pre>`}
    </div>`;

const renderDetail = (row: TraceRow): Rendered => {
  const { step, key, detail } = row;
  return html`<section class="flex flex-col gap-4" hidden data-step-detail="${key}" data-step-detail-kind="${step.kind}">
      <header class="flex min-w-0 flex-wrap items-center gap-2">${kindBadge(step.kind)}${retryBadge(step.retries)}${step.name === '' ? UNNAMED : html`<span class="min-w-0 break-words text-[0.9rem] font-semibold">${step.name}</span>`}</header>
      ${renderMetadata(row)}
      ${renderTokens(row)}
      ${detail.excerpts.map(renderExcerpt)}
      <a href="${detail.transcriptHref}" class="${LINK} text-[0.9rem]" data-detail-transcript>${TRANSCRIPT_LINK_TEXT}</a>
    </section>`;
};

const renderDetails = (rows: TraceRow[]): Rendered =>
  html`<aside class="${CARD} min-w-0 p-4 @2xl:sticky @2xl:top-2 @2xl:self-start" aria-label="${DETAILS_LABEL}" data-trace-detail>
      <p class="m-0 text-[0.9rem] text-muted" data-detail-empty>${NO_STEP_CHOSEN}</p>
      ${rows.map(renderDetail)}
    </aside>`;

const renderSummary = ({ calls, cost, cacheHit, misses }: TraceView): Rendered =>
  html`<summary class="${DISCLOSURE} flex-wrap" data-trace-summary>
      <span class="${SECTION_TITLE}">Trace</span>
      <span class="${SUMMARY_FIGURE}">${calls}</span>
      <span class="${SUMMARY_FIGURE}">${cost}</span>
      ${cacheHit === null ? '' : html`<span class="${SUMMARY_FIGURE}">${cacheHit}</span>`}
      ${misses === null ? '' : html`<span class="${BADGE} bg-warning-soft text-warning" data-badge="cache-miss" title="${raw(MISSES_TITLE)}">${misses}</span>`}
    </summary>`;

const SELECTED = 'bg-surface text-fg shadow-sm';

const VIEW_BUTTON = 'rounded px-2.5 py-1 text-[0.8rem] font-semibold disabled:cursor-not-allowed disabled:text-muted disabled:opacity-60';

const renderViews = (trace: TraceView): Rendered =>
  html`<div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2">
      <span class="inline-flex gap-0.5 rounded-md bg-raised p-0.5" role="group" aria-label="Bars show">
        ${trace.timed ? html`<button type="button" class="${VIEW_BUTTON} ${SELECTED}" data-trace-view="time" aria-pressed="true">Time</button>` : html`<button type="button" class="${VIEW_BUTTON}" data-trace-view="time" disabled>Time</button>`}
        <button type="button" class="${VIEW_BUTTON}${trace.timed ? '' : ` ${SELECTED}`}" data-trace-view="cost" aria-pressed="${trace.timed ? 'false' : 'true'}">Cost</button>
      </span>
      ${trace.timed ? '' : html`<span class="text-[0.8rem] text-muted" data-trace-note>${UNTIMED_NOTE}</span>`}
    </div>`;

export const renderTrace = (trace: Trace, subscription: boolean, runId: string, live: boolean): Rendered => {
  if (trace.calls === 0) return '';
  const view = traceViewOf(trace, subscription, runId, live);
  return html`<details class="${BLOCK} mb-4 border-line" data-trace-section>
    ${renderSummary(view)}
    <div class="${BAR_VIEWS} @container flex flex-col gap-3 rounded-t-none border-t border-line p-0" data-trace data-bars="${view.waterfall ? 'time' : 'cost'}">
      <div class="grid min-w-0 gap-3 @2xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div class="${CARD} @container min-w-0 rounded-t-none">
          ${renderViews(view)}
          <ul class="m-0 list-none p-2" role="tree" aria-label="Trace steps">${view.rows.map((row) => renderStep(row, view.waterfall))}</ul>
        </div>
        ${renderDetails(view.all)}
      </div>
    </div>
  </details>`;
};
