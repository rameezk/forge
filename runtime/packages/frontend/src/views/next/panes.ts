import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { ANVIL_ICON, PERSON_ICON, TICK_ICON } from './icons.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const PANE = 'contents min-[150rem]:flex min-[150rem]:min-h-0 min-[150rem]:min-w-0 min-[150rem]:flex-col';

const SCROLLER = 'min-[150rem]:relative min-[150rem]:min-h-0 min-[150rem]:overflow-y-auto';

export const renderSummaryPane = (content: Html): Html =>
  html`<div id="pane-summary" data-pane="summary" class="contents min-[150rem]:flex min-[150rem]:min-w-0 min-[150rem]:flex-col min-[150rem]:gap-4 min-[150rem]:*:shrink-0 ${SCROLLER}">${content}</div>`;

const ROLES = {
  'needs-you': { title: 'Needs you', icon: PERSON_ICON, badge: 'bg-person', tone: 'text-person' },
  'with-forge': { title: 'With forge', icon: ANVIL_ICON, badge: 'bg-forge', tone: 'text-forge' },
  landed: { title: 'Landed', icon: TICK_ICON, badge: 'bg-landed', tone: 'text-landed' },
};

export const renderListPane = (pane: keyof typeof ROLES, count: number, subtitle: string, content: (Html | '')[]): Html => {
  const { title, icon, badge, tone } = ROLES[pane];
  return html`<div id="pane-${pane}" data-pane="${pane}" class="${PANE} min-[150rem]:gap-2.5">
    <div class="hidden h-[30px] shrink-0 items-center gap-2.5 min-[150rem]:flex"><span aria-hidden="true" class="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-bg ${badge}">${icon}</span><h2 class="m-0 text-[15px] font-extrabold ${tone}">${title}</h2><span class="text-[15px] font-extrabold tabular-nums">${count}</span><span class="text-xs text-muted">${subtitle}</span></div>
    <div data-pane-body class="contents min-[150rem]:block min-[150rem]:rounded-xl min-[150rem]:border min-[150rem]:border-line min-[150rem]:bg-surface min-[150rem]:empty:hidden min-[150rem]:*:rounded-none min-[150rem]:*:border-0 min-[150rem]:[&>*+*]:border-t ${SCROLLER}">${content}</div>
  </div>`;
};
