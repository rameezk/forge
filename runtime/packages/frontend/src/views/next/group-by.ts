import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Grouping } from '../../overview-groups.ts';

const CHOICES: { grouping: Grouping; label: string; href: string }[] = [
  { grouping: 'stage', label: 'Stage', href: '/next' },
  { grouping: 'repository', label: 'Repository', href: '/next?group=repository' },
  { grouping: 'spec', label: 'Spec', href: '/next?group=spec' },
];

const CHOICE = 'flex h-11 flex-1 items-center justify-center whitespace-nowrap border-l border-line-strong text-[13px] no-underline first:border-l-0 hover:brightness-110 focus-visible:-outline-offset-2 lg:h-8 lg:flex-none lg:px-3 lg:text-[12.5px]';

const choiceClasses = (current: boolean): string => `${CHOICE} ${current ? 'bg-raised font-bold text-fg' : 'font-medium text-muted'}`;

export const renderGroupBy = (current: Grouping): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<nav aria-label="Group by" class="flex flex-col gap-1.5 lg:flex-row lg:items-center lg:gap-2.5">
    <span class="text-xs font-semibold text-muted">Group by</span>
    <div class="flex overflow-hidden rounded-[10px] border border-line-strong bg-surface lg:rounded-lg">${CHOICES.map(({ grouping, label, href }) =>
      grouping === current
        ? html`<a href="${href}" aria-current="true" class="${choiceClasses(true)}">${label}</a>`
        : html`<a href="${href}" class="${choiceClasses(false)}">${label}</a>`,
    )}</div>
  </nav>`;
