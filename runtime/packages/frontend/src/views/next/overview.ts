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
  find: string;
  grouping: Grouping;
}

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
  return nextLayout(
    'Overview',
    'overview',
    '/',
    display,
    html`<div class="flex flex-col gap-4 lg:grid lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-x-8 lg:*:col-span-2">
      <h1 class="m-0 text-[22px] leading-7 font-extrabold tracking-tight lg:col-[1/2]! lg:row-start-1 lg:text-[23px] lg:leading-[30px] lg:whitespace-nowrap">${needsAPerson} ${needsAPerson === 1 ? 'thing needs' : 'things need'} you</h1>
      ${renderSummary(board, whoActs, landed, runningLimit, narrowed === null && grouping === 'stage' ? '' : '/next')}
      ${renderMatrix(board, clock)}
      ${renderFind(term, grouping)}
      ${renderGroupBy(grouping, term)}
      ${nothingMatches ? renderNoMatch(term) : groups === null ? renderList(listed, timeline, clock) : renderGroupedList(groups, clock)}
    </div>`,
  );
};
