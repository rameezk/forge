import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatCost } from '../../format.ts';
import { ESTIMATED_TITLE, SUBSCRIPTION_TITLE } from '../../run-wording.ts';
import type { Step, StepKind } from '../../trace.ts';
import { BILLED_TITLE, CACHE_MISS_NOTE, CACHE_MISS_TITLE, DETAILS_LABEL, KIND_LABELS, KIND_TITLES, kindName, MISSES_TITLE, NO_STEP_CHOSEN, RETRY_TITLE, retryLabel, STEP_LIST_PRICE_TITLE, TRANSCRIPT_LINK_TEXT, UNNAMED_STEP, UNTIMED_NOTE, type TraceRow, type TraceView } from '../../trace-view.ts';
import { LINK } from './common.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const CHIP = 'inline-flex shrink-0 items-center rounded-full bg-raised px-1.5 text-[11.5px]/[18px] font-semibold';

const chip = (name: string, title: string, label: string, tone = 'text-fg'): Html =>
  html`<span class="${CHIP} ${tone}" data-badge="${name}" title="${raw(title)}">${label}</span>`;

const notRecorded = html`<span class="italic text-muted">not recorded</span>`;

const renderCost = ({ cost, usd, kind }: Step): Html | '' => {
  if (cost === null) return kind === 'subagent' ? html`${formatCost(usd)}` : '';
  switch (cost.basis) {
    case 'billed':
      return html`${formatCost(cost.usd)}<wbr> ${chip('billed', BILLED_TITLE, 'billed')}`;
    case 'estimated':
      return html`${formatCost(cost.usd)}<wbr> ${chip('estimated', ESTIMATED_TITLE, 'estimated')}`;
    case 'list-price':
      return html`<span title="${raw(STEP_LIST_PRICE_TITLE)}">${formatCost(cost.usd)}</span>`;
    case 'subscription':
      return chip('subscription', SUBSCRIPTION_TITLE, 'subscription');
    case 'pending':
      return html`<span class="italic">pending</span>`;
  }
};

const MARKS: Record<StepKind, string> = {
  generation: 'bg-forge',
  tool: 'bg-series-3',
  subagent: 'bg-fg',
  compaction: 'bg-forge',
  cache_warm: 'bg-forge',
};

const toneOf = ({ cacheMiss, kind }: Step): string => (cacheMiss ? 'bg-held' : MARKS[kind]);

const renderKind = (kind: StepKind): Html =>
  html`<span class="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-muted" data-badge="${kindName(kind)}" title="${KIND_TITLES[kind]}"><i aria-hidden="true" class="size-2 rounded-xs ${MARKS[kind]}"></i>${KIND_LABELS[kind]}</span>`;

const renderRetries = (retries: number): Html | '' =>
  retries === 0 ? '' : chip('retry', RETRY_TITLE, retryLabel(retries), 'text-held');

const renderName = ({ name }: Step, shape: string): Html =>
  name === ''
    ? html`<span class="min-w-0 truncate pr-0.5 italic text-muted" data-step-name>${UNNAMED_STEP}</span>`
    : html`<span class="min-w-0 ${shape}" data-step-name title="${name}">${name}</span>`;

const TRACK = 'relative col-start-1 row-start-2 block h-2 rounded-sm bg-raised @lg:col-start-2 @lg:row-start-1';

const renderBars = ({ step, costShare, timeline, open }: TraceRow, waterfall: boolean): Html => {
  const tone = toneOf(step);
  const fade = open ? ' [mask-image:linear-gradient(to_right,black_50%,transparent)]' : '';
  const time = timeline === null
    ? ''
    : html`<span class="absolute inset-y-0 min-w-0.5 rounded-sm ${tone}${fade}" data-step-time-bar style="left: ${timeline.left}%; width: ${timeline.width}%"></span>`;
  return html`${waterfall ? html`<span aria-hidden="true" class="${TRACK}" data-step-timeline>${time}</span>` : ''}<span aria-hidden="true" class="${TRACK}" data-step-track><span class="block h-2 rounded-sm ${tone}" data-step-bar style="width: ${costShare}%"></span></span>`;
};

const COLUMNS = 'grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_3.5rem_9.75rem] items-center gap-x-2.5 gap-y-1 @lg:grid-cols-[minmax(0,1fr)_minmax(3.75rem,26%)_3.5rem_9.75rem]';

const renderRow = (row: TraceRow, waterfall: boolean): Html => {
  const { step } = row;
  return html`<span class="${COLUMNS}"><span class="col-span-3 flex min-w-0 items-center gap-2 @lg:col-span-1">${step.cacheMiss ? chip('cache-miss', CACHE_MISS_TITLE, 'miss', 'text-held') : ''}${renderKind(step.kind)}${renderRetries(step.retries)}${renderName(step, 'truncate')}</span>${renderBars(row, waterfall)}${waterfall ? html`<span class="col-start-2 row-start-2 whitespace-nowrap text-right text-xs text-muted tabular-nums @lg:col-start-3 @lg:row-start-1" data-step-duration>${row.duration}</span>` : ''}<span class="col-start-3 row-start-2 whitespace-nowrap text-right text-xs text-muted tabular-nums @lg:col-start-4 @lg:row-start-1" data-step-cost>${renderCost(step)}</span></span>`;
};

const ROW = 'flex min-h-8 ultrawide:@max-3xl/trace:scroll-mb-[45dvh] cursor-pointer items-start py-1.5 pr-3.5 hover:bg-raised aria-selected:bg-raised aria-selected:shadow-[inset_3px_0_0_var(--color-fg)] focus-visible:-outline-offset-2';

const indent = (depth: number, leaf: boolean): string => `padding-left: ${0.875 + depth + (leaf ? 1.125 : 0)}rem`;

const TOGGLE = html`<span class="mr-1.5 inline-flex h-5 w-3 shrink-0 items-center justify-center text-[0.6rem] text-muted group-open/branch:rotate-90" aria-hidden="true" data-step-toggle>▶</span>`;

const renderStep = (row: TraceRow, waterfall: boolean): Html => {
  const { step, key, depth } = row;
  const attributes = html`role="treeitem" aria-level="${depth + 1}" aria-selected="false" tabindex="${key === '0' ? 0 : -1}" data-step-key="${key}" data-step-kind="${step.kind}"${step.cacheMiss ? html` data-cache-miss` : ''}${step.retries === 0 ? '' : html` data-retried`}${row.open ? html` data-step-open` : ''}`;
  const tone = step.cacheMiss ? ' bg-held-soft' : '';
  if (row.children.length === 0) {
    return html`<li role="none"><div class="${ROW}${tone}" style="${indent(depth, true)}" data-step ${attributes}>${renderRow(row, waterfall)}</div></li>`;
  }
  return html`<li role="none"><details open class="group/branch" data-step-branch>
      <summary class="${ROW} list-none [&::-webkit-details-marker]:hidden${tone}" style="${indent(depth, false)}" aria-expanded="true" data-step ${attributes}>${TOGGLE}${renderRow(row, waterfall)}</summary>
      <ul class="m-0 list-none p-0" role="group">${row.children.map((child) => renderStep(child, waterfall))}</ul>
    </details></li>`;
};

const LABEL = 'm-0 text-xs font-semibold text-muted';

const TERMS = 'm-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1 text-[12.5px]';

const renderTerm = (label: string, value: Html | string, attribute: Html): Html =>
  html`<dt class="text-muted">${label}</dt><dd class="m-0 min-w-0 break-words tabular-nums" ${attribute}>${value}</dd>`;

const renderSection = (label: string, body: Html, attribute: Html | '' = ''): Html =>
  html`<div class="flex min-w-0 flex-col gap-1.5" ${attribute}><h3 class="${LABEL}">${label}</h3>${body}</div>`;

const renderTokens = ({ step, detail: { tokens } }: TraceRow): Html | '' => {
  if (step.generation === null) return '';
  const body = tokens === null
    ? html`<p class="m-0">${notRecorded}</p>`
    : html`<dl class="${TERMS}">${tokens.map(({ name, label, value }) => renderTerm(label, value, html`data-token="${name}"`))}</dl>`;
  const note = step.cacheMiss ? html`<p class="m-0 rounded-md bg-held-soft px-2.5 py-1.5 text-xs text-held" data-detail-cache-miss>${raw(CACHE_MISS_NOTE)}</p>` : '';
  return renderSection('Tokens', html`${body}${note}`, html`data-detail-tokens`);
};

const renderExcerpt = ({ name, label, text, failed }: TraceRow['detail']['excerpts'][number]): Html =>
  renderSection(
    label,
    text === null
      ? html`<p class="m-0">${notRecorded}</p>`
      : html`<pre class="m-0 rounded-lg bg-raised px-3 py-2.5 text-xs/[18px] whitespace-pre-wrap wrap-anywhere ${failed ? 'text-problem' : ''}" data-detail-${name}>${text}</pre>`,
  );

const renderDetail = (row: TraceRow): Html => {
  const { step, key, detail } = row;
  return html`<section class="flex flex-col gap-3.5" hidden data-step-detail="${key}" data-step-detail-kind="${step.kind}">
      <header class="flex min-w-0 flex-wrap items-center gap-2">${renderKind(step.kind)}${renderRetries(step.retries)}${renderName(step, 'break-words font-bold')}</header>
      <dl class="${TERMS}" data-detail-meta>${detail.meta.map(({ name, label, value }) => renderTerm(label, value ?? notRecorded, html`data-detail-${name}`))}${detail.costed ? renderTerm('Cost', html`${renderCost(step)}`, html`data-detail-cost`) : ''}</dl>
      ${renderTokens(row)}
      ${detail.excerpts.map(renderExcerpt)}
      <a href="/next${detail.transcriptHref}" class="self-start ${LINK}" data-detail-transcript>${TRANSCRIPT_LINK_TEXT}</a>
    </section>`;
};

const VIEW_BUTTON = 'min-h-11 rounded-md px-4 text-xs font-semibold text-muted aria-pressed:bg-raised aria-pressed:text-fg disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-7 lg:px-3';

const renderViews = ({ timed }: TraceView): Html =>
  html`<div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3.5 py-2">
      <span class="inline-flex gap-0.5 rounded-lg border border-line p-0.5" role="group" aria-label="Bars show">
        <button type="button" class="${VIEW_BUTTON}" data-trace-view="time" ${timed ? html`aria-pressed="true"` : html`disabled`}>Time</button>
        <button type="button" class="${VIEW_BUTTON}" data-trace-view="cost" aria-pressed="${timed ? 'false' : 'true'}">Cost</button>
      </span>
      ${timed ? '' : html`<span class="text-xs text-muted" data-trace-note>${UNTIMED_NOTE}</span>`}
    </div>`;

const renderSummary = ({ calls, cost, cacheHit, misses }: TraceView): Html =>
  html`<summary class="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 [&::-webkit-details-marker]:hidden before:w-3 before:text-center before:text-[0.65rem] before:text-muted before:content-['▶'] group-open/trace:before:rotate-90 lg:px-4 ultrawide:pointer-events-none ultrawide:before:hidden" data-trace-summary>
      <h2 class="m-0 text-sm font-extrabold">Trace</h2>
      <span class="text-xs text-muted tabular-nums">${calls}</span>
      <span class="text-xs text-muted tabular-nums">${cost}</span>
      ${cacheHit === null ? '' : html`<span class="text-xs text-muted tabular-nums">${cacheHit}</span>`}
      ${misses === null ? '' : chip('cache-miss', MISSES_TITLE, misses, 'text-held')}
    </summary>`;

const BAR_VIEWS = '[&[data-bars=time]_[data-step-track]]:hidden [&[data-bars=cost]_[data-step-timeline]]:hidden';

export const renderTrace = (view: TraceView, placement: string): Html =>
  html`<details class="group/trace min-w-0 rounded-xl border border-line bg-surface ultrawide:details-content:block ultrawide:details-content:[content-visibility:visible] ${placement}" data-trace-section data-open-on-ultrawide>
    ${renderSummary(view)}
    <div class="${BAR_VIEWS} @container/trace border-t border-line" data-trace data-bars="${view.waterfall ? 'time' : 'cost'}">
      ${renderViews(view)}
      <div class="grid min-w-0 @3xl:grid-cols-[minmax(0,1fr)_21.25rem] ultrawide:@max-3xl:block">
        <ul class="@container m-0 min-w-0 list-none p-0 py-1 lg:max-h-[20.625rem] lg:overflow-y-auto ultrawide:max-h-none" role="tree" aria-label="Trace steps">${view.rows.map((row) => renderStep(row, view.waterfall))}</ul>
        <aside class="min-w-0 border-t border-line p-3.5 @3xl:sticky @3xl:top-0 @3xl:max-h-[80dvh] @3xl:self-start @3xl:overflow-y-auto @3xl:border-t-0 @3xl:border-l ultrawide:@max-3xl:sticky ultrawide:@max-3xl:bottom-0 ultrawide:@max-3xl:max-h-[45dvh] ultrawide:@max-3xl:overflow-y-auto ultrawide:@max-3xl:bg-surface" aria-label="${DETAILS_LABEL}" data-trace-detail>
          <p class="m-0 text-muted" data-detail-empty>${NO_STEP_CHOSEN}</p>
          ${view.all.map(renderDetail)}
        </aside>
      </div>
    </div>
  </details>`;
