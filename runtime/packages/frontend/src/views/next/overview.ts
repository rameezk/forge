import { html } from 'hono/html';
import type { Queue } from '@forge/shared';
import type { Board } from '../../board.ts';
import type { NextDisplay } from '../../display.ts';
import type { Landed } from '../../landed.ts';
import { readOverviewList } from '../../overview-list.ts';
import type { WhoActs } from '../../who-acts.ts';
import { nextLayout } from './layout.ts';
import { renderList } from './list.ts';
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
}

export const overviewPage = ({ display, board, whoActs, landed, queue, runningLimit, now }: Overview) => {
  const { needsAPerson } = whoActs.counts;
  return nextLayout(
    'Overview',
    'overview',
    '/',
    display,
    html`<div class="flex flex-col gap-4">
      <h1 class="m-0 text-[22px] leading-7 font-extrabold tracking-tight lg:text-[23px] lg:leading-[30px]">${needsAPerson} ${needsAPerson === 1 ? 'thing needs' : 'things need'} you</h1>
      ${renderSummary(board, whoActs, landed, runningLimit)}
      ${renderMatrix(board, { timeZone: display.timeZone, now })}
      ${renderList(readOverviewList(board, whoActs, landed), renderTimeline(queue, runningLimit, { timeZone: display.timeZone, now }), { timeZone: display.timeZone, now })}
    </div>`,
  );
};
