import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { forgeCommitHref, isLatest, shortCommit, type DeployStatus } from '../../deploy-status.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const CHIP = 'rounded-full px-2 py-0.5 font-semibold';

const behindChip = (deploy: DeployStatus): Html | '' => {
  const { forge, upstreamHead, behind } = deploy;
  if (forge === null || upstreamHead === null || behind === null) return '';
  return isLatest(deploy)
    ? html`<span data-forge-pill class="${CHIP} bg-raised text-landed">latest</span>`
    : html`<span data-forge-pill class="${CHIP} bg-raised text-fg">${behind} behind</span>`;
};

const failedChip = ({ error }: DeployStatus): Html | '' =>
  error === null ? '' : html`<a href="#deploy-error" data-deploy-failed title="The box could not switch to the head of its main; the attention band shows the error" class="${CHIP} bg-problem-soft text-problem no-underline">deploy failed</a>`;

export const renderForgeStatus = (deploy: DeployStatus | null): Html | '' => {
  if (deploy === null) return '';
  const href = forgeCommitHref(deploy);
  const commit = deploy.forge === null
    ? html`<span>unknown</span>`
    : href === null
      ? html`<code class="font-mono text-fg">${shortCommit(deploy.forge)}</code>`
      : html`<a href="${href}" data-forge-commit target="_blank" rel="noopener noreferrer" class="rounded-sm font-mono text-fg underline decoration-line-strong underline-offset-3">${shortCommit(deploy.forge)}</a>`;
  return html`<div data-forge-status class="flex flex-wrap items-center gap-2" title="The forge commit the box runs"><span>Forge</span>${commit}${behindChip(deploy)}${failedChip(deploy)}</div>`;
};
