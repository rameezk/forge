import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Board } from '../../board.ts';
import type { Landed } from '../../landed.ts';
import type { PersonTurn, WhoActs } from '../../who-acts.ts';
import { ANVIL_ICON, PERSON_ICON, TICK_ICON } from './icons.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

interface Figure {
  anchor: string;
  value: number;
  label: string;
  tone: string;
  extra: Html;
}

const renderFigure = ({ anchor, value, label, tone, extra }: Figure, listPage: string): Html =>
  html`<a href="${listPage}#${anchor}" data-figure class="group flex min-w-0 flex-col gap-0.5 rounded-sm no-underline"><span data-value class="text-[23px] leading-[27px] font-extrabold tracking-tight tabular-nums lg:text-[27px] lg:leading-[31px] ${value === 0 ? 'text-muted' : tone}">${value}</span> <span data-label class="text-[12.5px] leading-[17px] text-fg group-hover:underline">${label}</span> ${extra}</a>`;

interface Role {
  title: string;
  subtitle: string;
  icon: Html;
  badge: string;
  heading: string;
}

const PERSON: Role = { title: 'You', subtitle: 'a person acts', icon: PERSON_ICON, badge: 'bg-person', heading: 'text-person' };
const FORGE: Role = { title: 'Forge', subtitle: 'an agent acts, or will', icon: ANVIL_ICON, badge: 'bg-forge', heading: 'text-forge' };
const LANDED: Omit<Role, 'subtitle'> = { title: 'Landed', icon: TICK_ICON, badge: 'bg-landed', heading: 'text-landed' };

const renderPanel = (panel: string, { title, subtitle, icon, badge, heading }: Role, figures: Html): Html =>
  html`<div data-panel="${panel}" class="@container flex min-w-0 flex-col gap-3 bg-surface px-3.5 pt-3.5 pb-4 lg:px-[18px]">
    <div class="flex min-w-0 items-center gap-2.5"><span aria-hidden="true" class="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-bg ${badge}">${icon}</span><h2 class="m-0 text-sm font-bold ${heading}">${title}</h2><span class="text-muted">${subtitle}</span></div>
    ${figures}
  </div>`;

const TURNS: { turn: PersonTurn; anchor: string; label: string; tone: string; bar: string }[] = [
  { turn: 'to-review', anchor: 'in-review', label: 'to review', tone: 'text-person', bar: 'bg-person' },
  { turn: 'failed', anchor: 'failed', label: 'failed', tone: 'text-problem', bar: 'bg-problem' },
  { turn: 'to-do-by-hand', anchor: 'ready-for-human', label: 'to do by hand', tone: 'text-person', bar: 'bg-person' },
  { turn: 'to-hand-off', anchor: 'ready-for-agent', label: 'to hand off', tone: 'text-person', bar: 'bg-person' },
  { turn: 'to-refine', anchor: 'to-refine', label: 'to refine', tone: 'text-person', bar: 'bg-person' },
];

const EMPTY_SHARE = 1.5;

const renderShare = (value: number, total: number, bar: string): Html =>
  html`<span aria-hidden="true" class="mt-2 block h-[5px] overflow-hidden rounded-full bg-raised"><span class="block h-full rounded-full ${bar}" style="width: ${value === 0 ? EMPTY_SHARE : ((value / total) * 100).toFixed(1)}%"></span></span>`;

const renderPersonPanel = ({ turns, counts }: WhoActs, listPage: string): Html =>
  renderPanel('person', PERSON, html`<div class="grid grid-cols-3 gap-x-3 gap-y-3.5 @[30rem]:grid-cols-5 @[30rem]:gap-[18px]">
    ${TURNS.map(({ turn, anchor, label, tone, bar }) => renderFigure({ anchor, value: turns[turn], label, tone, extra: renderShare(turns[turn], counts.needsAPerson, bar) }, listPage))}
  </div>`);

const renderSquares = (count: number, square: string): Html =>
  html`<span aria-hidden="true" class="flex max-w-[168px] flex-wrap gap-[2.5px] lg:max-w-[220px] lg:gap-[3px]">${Array.from({ length: count }, () => html`<i class="block size-[7px] rounded-[2px] lg:size-2 ${square}"></i>`)}</span>`;

const renderExtra = (content: Html): Html => html`<span class="mt-[5px] flex min-h-[18px] flex-wrap items-center gap-x-2 gap-y-1">${content}</span>`;

const renderForgePanel = ({ running, totals }: Board, { waitingForSlot }: WhoActs, runningLimit: number, listPage: string): Html =>
  renderPanel('forge', FORGE, html`<div class="grid grid-cols-3 gap-3">
    ${renderFigure({ anchor: 'with-forge', value: running, label: 'running', tone: running >= runningLimit ? 'text-held' : 'text-forge', extra: renderExtra(html`${renderSquares(running, 'bg-forge')}<span class="text-muted">of ${runningLimit} ${runningLimit === 1 ? 'slot' : 'slots'}</span>`) }, listPage)}
    ${renderFigure({ anchor: 'with-forge', value: waitingForSlot, label: 'waiting for a slot', tone: 'text-forge', extra: renderExtra(renderSquares(waitingForSlot, 'border-[1.5px] border-forge')) }, listPage)}
    ${renderFigure({ anchor: 'blocked', value: totals.blocked, label: 'blocked', tone: 'text-forge', extra: renderExtra(html`<span class="text-muted">wait on other tickets</span>`) }, listPage)}
  </div>`);

const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' });

const BAR_HEIGHT_PX = 40;

const renderDayBars = ({ days }: Landed): Html => {
  const most = Math.max(1, ...days.map(({ count }) => count));
  const named = days.map((day) => ({ ...day, name: weekday.format(new Date(day.date)) }));
  return html`<div role="img" aria-label="Tickets landed on each of the last ${days.length} days: ${named.map(({ name, count }) => `${name} ${count}`).join(', ')}" class="flex flex-none items-end gap-2 lg:gap-1.5">
    ${named.map(({ date, name, count }, index) => {
      const today = index === named.length - 1;
      return html`<span data-day="${date}" title="${name}: ${count} landed"${today ? html` data-today` : ''} class="flex flex-col items-center gap-1 text-[11.5px] leading-[14px] ${today ? 'font-bold text-fg' : 'text-muted'}"><i class="block w-4 rounded-t-[3px] rounded-b-[1px] lg:w-[13px] ${today ? 'bg-landed' : 'bg-landed-dim'}" style="height: ${Math.max(2, Math.round((count / most) * BAR_HEIGHT_PX))}px"></i><span>${name.charAt(0)}</span></span>`;
    })}
  </div>`;
};

const renderLandedPanel = (landed: Landed, listPage: string): Html =>
  renderPanel('landed', { ...LANDED, subtitle: `last ${landed.days.length} days` }, html`<div class="flex flex-wrap items-end justify-between gap-4">
    ${renderFigure({ anchor: 'done', value: landed.total, label: landed.total === 1 ? 'ticket landed' : 'tickets landed', tone: 'text-landed', extra: renderExtra(html`<span class="text-muted">${landed.today} so far today</span>`) }, listPage)}
    ${renderDayBars(landed)}
  </div>`);

export const renderSummary = (board: Board, whoActs: WhoActs, landed: Landed, runningLimit: number, listPage: string): Html =>
  html`<section data-summary aria-label="Summary" class="flex flex-col gap-px overflow-hidden rounded-xl border border-line bg-line leading-[18px] lg:grid lg:grid-cols-[minmax(0,1.56fr)_minmax(0,1.25fr)_minmax(0,1fr)] ultrawide:flex">
    ${renderPersonPanel(whoActs, listPage)}
    ${renderForgePanel(board, whoActs, runningLimit, listPage)}
    ${renderLandedPanel(landed, listPage)}
  </section>`;
