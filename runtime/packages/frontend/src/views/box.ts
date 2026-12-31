import { html } from 'hono/html';
import type { BoxSample, WorkloadMemory } from '@forge/shared';
import { CARD, EMPTY, type Rendered } from './shared.ts';

const gib = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);

const renderMeter = (used: number, limit: number, label: string): Rendered =>
  html`<div role="meter" aria-label="Workload memory" aria-valuemin="0" aria-valuenow="${gib(used)}" aria-valuemax="${gib(limit)}" aria-valuetext="${label}" class="mt-2 h-2 overflow-hidden rounded-full bg-line">
    <div class="h-full bg-series-1" style="width: ${Math.min(100, (used / limit) * 100)}%"></div>
  </div>`;

const renderWorkloadMemory = ({ usedBytes, limitBytes }: WorkloadMemory): Rendered => {
  const label = limitBytes === null ? `${gib(usedBytes)} GiB, no shared limit` : `${gib(usedBytes)} of ${gib(limitBytes)} GiB`;
  return html`<section class="${CARD} max-w-xs p-4" data-box-memory>
    <h2 class="m-0 text-xs font-semibold uppercase tracking-[0.05em] text-muted">Workload memory</h2>
    <p class="m-0 mt-1 text-xl font-bold tabular-nums">${label}</p>
    ${limitBytes === null ? '' : renderMeter(usedBytes, limitBytes, label)}
  </section>`;
};

export const renderBoxReadings = (sample: BoxSample | null): Rendered =>
  sample === null ? html`<p class="${EMPTY}" data-empty>The box has not been sampled yet.</p>` : renderWorkloadMemory(sample.workloadMemory);
