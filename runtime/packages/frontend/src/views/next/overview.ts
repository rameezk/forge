import { html } from 'hono/html';
import type { NextDisplay } from '../../display.ts';
import { nextLayout } from './layout.ts';

export const overviewPage = (display: NextDisplay) =>
  nextLayout('Overview', 'overview', '/', display, html`<h1 class="m-0 text-2xl font-extrabold tracking-tight">Overview</h1>`);
