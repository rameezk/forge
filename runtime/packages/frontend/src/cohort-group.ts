import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';

export const GROUP_HEADER = 'border-t border-line bg-raised px-2.5 py-2 text-left text-xs font-semibold uppercase tracking-[0.05em] text-fg';

export const renderCollapsedGroup = ({
  group,
  title,
  count,
  detail = '',
  span = 1,
  rows,
}: {
  group: string;
  title: string;
  count: number;
  detail?: HtmlEscapedString | Promise<HtmlEscapedString> | '';
  span?: number;
  rows: unknown;
}): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<tbody data-cohort-group="${group}" data-collapsed class="data-[collapsed]:[&>tr:not([data-group-header])]:hidden">
    <tr data-group-header><th scope="colgroup" colspan="${span}" class="${GROUP_HEADER}"><button type="button" data-group-toggle aria-expanded="false" class="group flex w-full cursor-pointer items-baseline gap-2 border-0 bg-transparent p-0 text-left font-[inherit] text-[inherit] uppercase tracking-[inherit] text-fg"><span class="sticky left-2.5 flex items-baseline gap-2"><span aria-hidden="true" class="inline-block w-3 text-center text-[0.65rem] text-muted transition-transform group-aria-expanded:rotate-90">▶</span>${title}<span class="tabular-nums" data-group-count>${count}</span>${detail}</span></button></th></tr>
    ${rows}
  </tbody>`;
