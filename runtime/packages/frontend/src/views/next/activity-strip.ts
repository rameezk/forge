import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { WhoActsCounts } from '../../who-acts.ts';
import { anvilIcon, crossIcon, personIcon } from './icons.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const SMALL_ICON = 'size-[52%]';

const PERSON_ICON = personIcon(SMALL_ICON);

const ANVIL_ICON = anvilIcon('size-[66%]');

const CROSS_ICON = crossIcon(SMALL_ICON);

interface Count {
  anchor: string;
  value: number;
  label: string;
  title: string;
  icon: Html;
  badge: string;
  text: string;
}

const countsOf = ({ needsAPerson, withForge, failed }: WhoActsCounts): Count[] => [
  { anchor: 'needs-you', value: needsAPerson, label: needsAPerson === 1 ? 'needs you' : 'need you', title: 'Requests, tickets and pull requests where a person is the next to act', icon: PERSON_ICON, badge: 'bg-person', text: 'text-person' },
  { anchor: 'with-forge', value: withForge, label: 'with forge', title: 'Running, queued, and pull requests forge is merging or working on', icon: ANVIL_ICON, badge: 'bg-forge', text: 'text-forge' },
  { anchor: 'failed', value: failed, label: 'failed', title: 'Tickets whose last run failed', icon: CROSS_ICON, badge: 'bg-problem', text: 'text-problem' },
];

const renderCount = ({ anchor, value, label, title, icon, badge, text }: Count): Html =>
  html`<a href="/next#${anchor}" title="${title}" aria-label="${value} ${label}" class="flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-sm no-underline lg:gap-[7px] min-[90rem]:grid min-[90rem]:min-h-0 min-[90rem]:grid-cols-[auto_auto] min-[90rem]:gap-x-[9px] min-[90rem]:gap-y-0 min-[90rem]:leading-tight"><span class="inline-flex size-5 shrink-0 items-center justify-center rounded-full lg:size-6 min-[90rem]:row-span-2 ${badge} text-bg">${icon}</span> <span class="text-sm font-extrabold tabular-nums lg:text-[15px] ${text}">${value}</span> <span class="hidden text-xs text-muted min-[90rem]:block">${label}</span></a>`;

export const renderActivityStrip = (counts: WhoActsCounts): Html =>
  html`<section data-activity-strip aria-label="What forge is doing now" class="flex items-center gap-3.5 lg:fixed lg:top-0 lg:right-0 lg:left-[13.5rem] lg:h-strip lg:gap-4 lg:border-b lg:border-line lg:bg-surface lg:px-5 min-[90rem]:gap-[22px] min-[90rem]:px-6 min-[150rem]:left-[15rem]">${countsOf(counts).map(renderCount)}</section>`;
