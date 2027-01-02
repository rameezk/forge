import { html } from 'hono/html';
import type { Queue } from '@forge/shared';
import type { Board } from '../../board.ts';
import type { NextDisplay } from '../../display.ts';
import type { Landed } from '../../landed.ts';
import { overviewFind } from '../../overview-find.ts';
import { groupOverview, type Grouping } from '../../overview-groups.ts';
import { readOverviewList } from '../../overview-list.ts';
import type { WhoActs } from '../../who-acts.ts';
import { renderFind, renderNoMatch } from './find.ts';
import { nextLayout } from './layout.ts';
import { renderGroupBy, type GroupChoice } from './group-by.ts';
import { renderGroupedList, renderList } from './list.ts';
import { renderMatrix } from './matrix.ts';
import { renderListPane, renderSummaryPane, renderTicketsPane } from './panes.ts';
import { renderSummary } from './summary.ts';
import { renderTimeline } from './timeline.ts';

export interface Overview {
  display: NextDisplay;
  board: Board;
  whoActs: WhoActs;
  landed: Landed;
  queue: Queue;
  runningLimit: number;
  now: Date;
  find: string;
  grouping: Grouping;
}

const GROUPINGS: readonly { value: Grouping; label: string }[] = [
  { value: 'stage', label: 'Stage' },
  { value: 'repository', label: 'Repository' },
  { value: 'spec', label: 'Spec' },
];

const groupingHref = (grouping: Grouping, term: string): string => {
  const params = new URLSearchParams();
  if (grouping !== 'stage') params.set('group', grouping);
  if (term !== '') params.set('find', term);
  const query = params.toString();
  return query === '' ? '/next' : `/next?${query}`;
};

const groupChoices = (current: Grouping, term: string): GroupChoice[] =>
  GROUPINGS.map(({ value, label }) => ({ label, href: groupingHref(value, term), current: value === current }));

export const overviewPage = ({ display, board, whoActs, landed, queue, runningLimit, now, find, grouping }: Overview) => {
  const { needsAPerson } = whoActs.counts;
  const clock = { timeZone: display.timeZone, now };
  const term = find.trim();
  const narrowed = overviewFind(term, board);
  const list = readOverviewList(board, whoActs, landed);
  const listed = narrowed?.inList(list) ?? list;
  const timeline = renderTimeline(queue, runningLimit, clock, narrowed);
  const groups = grouping === 'stage' ? null : groupOverview(listed, narrowed?.inQueue(queue) ?? queue, board, grouping);
  const nothingMatches = narrowed !== null && (groups === null ? timeline === '' && Object.values(listed).every((rows) => rows.length === 0) : groups.length === 0);
  const renderStagePanes = () => {
    const { needsYou, blocked, done } = renderList(listed, clock);
    return [
      renderListPane('needs-you', needsAPerson, 'a person acts', [needsYou]),
      renderListPane('with-forge', whoActs.counts.withForge, 'an agent acts, or will', [timeline, blocked]),
      renderListPane('landed', landed.total, `closed in the last ${landed.days.length} days`, [done]),
    ];
  };
  return nextLayout(
    'Overview',
    'overview',
    '/',
    display,
    html`<div class="ultrawide:relative ultrawide:min-h-[30rem] ultrawide:flex-1"><div class="flex flex-col gap-4 lg:grid lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-x-8 ultrawide:absolute ultrawide:inset-0 ultrawide:grid-cols-[minmax(0,1.05fr)_repeat(3,minmax(0,1fr))] ultrawide:grid-rows-[minmax(0,1fr)] ultrawide:items-stretch ultrawide:gap-5">
      ${renderSummaryPane(
        html`<h1 class="m-0 text-[22px] leading-7 font-extrabold tracking-tight lg:col-[1/2]! lg:row-start-1 lg:text-[23px] lg:leading-[30px] lg:whitespace-nowrap ultrawide:-order-2 ultrawide:w-auto!">${needsAPerson} ${needsAPerson === 1 ? 'thing needs' : 'things need'} you</h1>
          ${renderSummary(board, whoActs, landed, runningLimit, narrowed === null && grouping === 'stage' ? '' : '/next')}
          ${renderMatrix(board, clock)}
          ${renderFind(term, grouping)}
          <div class="ultrawide:-order-1">${renderGroupBy(groupChoices(grouping, term))}</div>`,
      )}
      ${nothingMatches ? renderTicketsPane(renderNoMatch(term)) : groups === null ? renderStagePanes() : renderTicketsPane(renderGroupedList(groups, clock))}
    </div></div>`,
    { fits: 'ultrawide' },
  );
};
