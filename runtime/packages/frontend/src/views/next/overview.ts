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
  return nextLayout(
    'Overview',
    'overview',
    '/',
    display,
    html`<div class="flex flex-col gap-4">
      <h1 class="m-0 text-[22px] leading-7 font-extrabold tracking-tight lg:text-[23px] lg:leading-[30px]">${needsAPerson} ${needsAPerson === 1 ? 'thing needs' : 'things need'} you</h1>
      ${renderSummary(board, whoActs, landed, runningLimit, grouping === 'stage' ? '' : '/next')}
      ${renderMatrix(board, clock)}
      ${renderGroupBy(grouping)}
      ${grouping === 'stage' ? renderList(list, renderTimeline(queue, runningLimit, clock), clock) : renderGroupedList(groupOverview(list, queue, board, grouping), clock)}
    </div>`,
  );
};
