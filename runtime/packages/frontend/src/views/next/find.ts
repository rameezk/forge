import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Grouping } from '../../overview-groups.ts';
import { searchIcon } from './icons.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export const renderFind = (term: string, grouping: Grouping): Html =>
  html`<form role="search" action="/next" method="get" class="flex flex-col gap-1.5 lg:col-[2/3]! lg:row-start-1 lg:flex-row lg:items-center lg:gap-2.5 lg:justify-self-end ultrawide:-order-2 ultrawide:w-auto!">
    ${grouping === 'stage' ? '' : html`<input type="hidden" name="group" value="${grouping}" />`}
    <label for="find" class="text-xs font-semibold whitespace-nowrap text-muted">Find a ticket</label>
    <span class="relative flex items-center">${searchIcon('pointer-events-none absolute left-2.5 size-3.5 text-muted')}<input id="find" type="search" name="find" value="${term}" placeholder="Title, number, repository or spec" enterkeyhint="search" class="h-11 w-full rounded-[10px] border border-line-strong bg-surface pr-2.5 pl-8 text-[13.5px] lg:h-8 lg:w-[330px] lg:rounded-lg lg:text-[12.5px]" /></span>
  </form>`;

export const renderNoMatch = (term: string): Html =>
  html`<p data-no-match class="m-0 rounded-xl border border-line bg-surface px-3.5 py-3 text-[13px] break-words text-muted lg:px-4">Nothing matches “${term}”.</p>`;
