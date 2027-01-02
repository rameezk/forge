import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatDate, formatElapsed, formatMinute, formatStarted } from '../../format.ts';

export interface ViewClock {
  timeZone: string;
  now: Date;
}

export const shortTime = (iso: string, { timeZone, now }: ViewClock, label: string): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const [date, time] = formatMinute(iso, timeZone).split(' ');
  const day = date === formatDate(now.toISOString(), timeZone) ? '' : html`<span class="whitespace-nowrap">${date!.slice(5)}</span> `;
  return html`<time datetime="${iso}" title="${label} ${formatStarted(iso, timeZone)}">${day}${time}</time>`;
};

export const renderRunningFor = (since: string, { now }: ViewClock): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`running <span data-elapsed-since="${since}">${formatElapsed(now.getTime() - Date.parse(since))}</span>`;

export const renderSince = (iso: string, clock: ViewClock, label: string): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<span class="text-xs whitespace-nowrap text-muted tabular-nums lg:ml-auto">since ${shortTime(iso, clock, label)}</span>`;
