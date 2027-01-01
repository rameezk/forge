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
import { renderListPane, renderSummaryPane } from './panes.ts';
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
  const clock = { timeZone: display.timeZone, now };
  const list = renderList(readOverviewList(board, whoActs, landed), clock);
  return nextLayout(
    'Overview',
    'overview',
    '/',
    display,
    html`<div class="min-[150rem]:relative min-[150rem]:min-h-[30rem] min-[150rem]:flex-1"><div class="flex flex-col gap-4 min-[150rem]:absolute min-[150rem]:inset-0 min-[150rem]:grid min-[150rem]:grid-cols-[minmax(0,1.05fr)_repeat(3,minmax(0,1fr))] min-[150rem]:grid-rows-[minmax(0,1fr)] min-[150rem]:gap-5">
      ${renderSummaryPane(
        html`<h1 class="m-0 text-[22px] leading-7 font-extrabold tracking-tight lg:text-[23px] lg:leading-[30px]">${needsAPerson} ${needsAPerson === 1 ? 'thing needs' : 'things need'} you</h1>
          ${renderSummary(board, whoActs, landed, runningLimit)}
          ${renderMatrix(board, clock)}`,
      )}
      ${renderListPane('needs-you', needsAPerson, 'a person acts', [list.needsYou])}
      ${renderListPane('with-forge', whoActs.counts.withForge, 'an agent acts, or will', [renderTimeline(queue, runningLimit, clock), list.blocked])}
      ${renderListPane('landed', landed.total, `closed in the last ${landed.days.length} days`, [list.done])}
    </div></div>`,
    { fitsUltrawide: true },
  );
};
