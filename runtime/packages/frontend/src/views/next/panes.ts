import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { ANVIL_ICON, PERSON_ICON, TICK_ICON } from './icons.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const PANE = 'contents lg:*:col-span-2 ultrawide:flex ultrawide:min-w-0';

const SCROLLER = 'ultrawide:relative ultrawide:min-h-0 ultrawide:overflow-y-auto';

export const renderSummaryPane = (content: Html): Html =>
  html`<div id="pane-summary" data-pane="summary" class="${PANE} ultrawide:flex-row ultrawide:flex-wrap ultrawide:content-start ultrawide:items-center ultrawide:justify-between ultrawide:gap-x-8 ultrawide:gap-y-4 ultrawide:*:w-full ultrawide:*:shrink-0 ${SCROLLER}">${content}</div>`;

const renderBody = (content: (Html | '')[]): Html =>
  html`<div data-pane-body class="contents lg:*:col-span-2 ultrawide:block ultrawide:rounded-xl ultrawide:border ultrawide:border-line ultrawide:bg-surface ultrawide:empty:hidden ultrawide:*:rounded-none ultrawide:*:border-0 ultrawide:[&>*+*]:border-t ${SCROLLER}">${content}</div>`;

export const renderTicketsPane = (content: Html | ''): Html =>
  html`<div id="pane-tickets" data-pane="tickets" class="${PANE} ultrawide:col-span-3 ultrawide:min-h-0 ultrawide:flex-col">${renderBody([content])}</div>`;

const ROLES = {
  'needs-you': { title: 'Needs you', icon: PERSON_ICON, badge: 'bg-person', tone: 'text-person' },
  'with-forge': { title: 'With forge', icon: ANVIL_ICON, badge: 'bg-forge', tone: 'text-forge' },
  landed: { title: 'Landed', icon: TICK_ICON, badge: 'bg-landed', tone: 'text-landed' },
};

export const renderListPane = (pane: keyof typeof ROLES, count: number, subtitle: string, content: (Html | '')[]): Html => {
  const { title, icon, badge, tone } = ROLES[pane];
  return html`<div id="pane-${pane}" data-pane="${pane}" class="${PANE} ultrawide:min-h-0 ultrawide:flex-col ultrawide:gap-2.5">
    <div class="hidden h-[30px] shrink-0 items-center gap-2.5 ultrawide:flex"><span aria-hidden="true" class="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-bg ${badge}">${icon}</span><h2 class="m-0 text-[15px] font-extrabold ${tone}">${title}</h2><span class="text-[15px] font-extrabold tabular-nums">${count}</span><span class="text-xs text-muted">${subtitle}</span></div>
    ${renderBody(content)}
  </div>`;
};
