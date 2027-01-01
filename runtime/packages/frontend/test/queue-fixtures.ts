import type { Store, Mergeable, Ticket, UrgencyLevel } from '@forge/shared';
import type { AppOptions } from '../src/index.ts';
import { textOf } from './html.ts';

export const NOW = new Date('2026-09-29T12:00:00.000Z');

export const ticket = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/rameezk/forge/issues/${number}`,
  parent: null,
  createdAt: `2026-09-28T10:00:${String(number % 60).padStart(2, '0')}Z`,
  forgeReady: true,
  forHuman: false,
  blocked: false,
  blockedBy: [],
  unreadableBlockers: 0,
  assignees: [],
  version: `v${number}`,
  ...overrides,
});

export const poll = (store: Store, repository: string, tickets: Ticket[], failures: string[] = []): void => {
  const github = `rameezk/${repository}`;
  store.frontier.replaceFrontier({ repository, github, polledAt: NOW.toISOString(), tickets, closed: [], requests: [] });
  store.frontier.recordBranchRules({ repository, github, failures });
};

export const grade = (store: Store, repository: string, number: number, level: UrgencyLevel, uncertain = false): void => {
  store.urgency.recordGrade({
    repository,
    number,
    version: `v${number}`,
    fingerprint: 'fingerprint',
    model: 'typesafe/jev-1.13',
    probabilities: { critical: 0.25, high: 0.25, normal: 0.25, low: 0.25 },
    score: 0.5,
    confidence: 0.9,
    level,
    uncertain,
    costUsd: 0,
    gradedAt: NOW.toISOString(),
  });
};

export const pullUrl = (repository: string, number: number): string => `https://github.com/rameezk/${repository}/pull/${number}`;

export const watch = (
  store: Store,
  repository: string,
  pulls: { number: number; closes?: number[]; mergeable?: Mergeable; feedbackAt?: string }[],
): void => {
  store.workloads.recordWatchedPullRequests(
    repository,
    pulls.map(({ number, closes = [], mergeable = 'MERGEABLE', feedbackAt = null }) => ({
      number,
      url: pullUrl(repository, number),
      closes,
      newestFeedbackAt: feedbackAt,
      mergeable,
      headSha: 'head',
      defaultSha: 'default',
      draft: false,
    })),
  );
};

export const EVERY_WORKER: Partial<AppOptions> = {
  ticketRepositories: ['forge', 'dotfiles', 'notes'],
  feedbackRepositories: ['forge', 'dotfiles', 'notes'],
  conflictRepositories: ['forge', 'dotfiles', 'notes'],
  quietPeriodSeconds: 600,
  dispatchOrder: 'urgency',
  clock: () => NOW,
};

export const issueUrl = (repository: string, number: number): string => `https://github.com/rameezk/${repository}/issues/${number}`;

export const waitsOn = (...blockers: [string, number][]): Partial<Ticket> => ({
  blocked: true,
  blockedBy: blockers.map(([repository, number]) => ({ github: `rameezk/${repository}`, number, url: issueUrl(repository, number) })),
});

export const plainText = (fragment: string): string => textOf(fragment).replaceAll('&#39;', "'");
