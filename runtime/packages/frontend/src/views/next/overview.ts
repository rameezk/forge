import { html } from 'hono/html';
import type { Queue } from '@forge/shared';
import type { Board } from '../../board.ts';
import type { NextDisplay } from '../../display.ts';
import type { Landed } from '../../landed.ts';
import { groupOverview, type Grouping } from '../../overview-groups.ts';
import { readOverviewList } from '../../overview-list.ts';
import type { WhoActs } from '../../who-acts.ts';
import { nextLayout } from './layout.ts';
import { renderGroupBy } from './group-by.ts';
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
  grouping: Grouping;
}

export const overviewPage = ({ display, board, whoActs, landed, queue, runningLimit, now, grouping }: Overview) => {
  const { needsAPerson } = whoActs.counts;
  const clock = { timeZone: display.timeZone, now };
  const list = readOverviewList(board, whoActs, landed);
  const renderStagePanes = () => {
    const { needsYou, blocked, done } = renderList(list, clock);
    return [
      renderListPane('needs-you', needsAPerson, 'a person acts', [needsYou]),
      renderListPane('with-forge', whoActs.counts.withForge, 'an agent acts, or will', [renderTimeline(queue, runningLimit, clock), blocked]),
      renderListPane('landed', landed.total, `closed in the last ${landed.days.length} days`, [done]),
    ];
  };
  return nextLayout(
    'Overview',
    'overview',
    '/',
    display,
    html`<div class="ultrawide:relative ultrawide:min-h-[30rem] ultrawide:flex-1"><div class="flex flex-col gap-4 ultrawide:absolute ultrawide:inset-0 ultrawide:grid ultrawide:grid-cols-[minmax(0,1.05fr)_repeat(3,minmax(0,1fr))] ultrawide:grid-rows-[minmax(0,1fr)] ultrawide:gap-5">
      ${renderSummaryPane(
        html`<h1 class="m-0 text-[22px] leading-7 font-extrabold tracking-tight ultrawide:-order-2 lg:text-[23px] lg:leading-[30px]">${needsAPerson} ${needsAPerson === 1 ? 'thing needs' : 'things need'} you</h1>
          ${renderSummary(board, whoActs, landed, runningLimit, grouping === 'stage' ? '' : '/next')}
          ${renderMatrix(board, clock)}
          <div class="ultrawide:-order-1">${renderGroupBy(grouping)}</div>`,
      )}
      ${grouping === 'stage' ? renderStagePanes() : renderTicketsPane(renderGroupedList(groupOverview(list, queue, board, grouping), clock))}
    </div></div>`,
    { fitsUltrawide: true },
  );
};
