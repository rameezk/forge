import { html } from 'hono/html';
import type { Board } from '../../board.ts';
import type { NextDisplay } from '../../display.ts';
import { nextLayout } from './layout.ts';
import { renderMatrix } from './matrix.ts';

export const overviewPage = (display: NextDisplay, board: Board, now: Date) =>
  nextLayout('Overview', 'overview', '/', display, html`<h1 class="m-0 text-2xl font-extrabold tracking-tight">Overview</h1>${renderMatrix(board, { timeZone: display.timeZone, now })}`);
