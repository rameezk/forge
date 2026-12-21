import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  errorMessage,
  addEyes,
  appIdentity,
  autoApproveTickets,
  checkBranchRules,
  ensureLabels,
  installationTokens,
  oldestFirst,
  queryClosed,
  queryFrontier,
  queryPullRequest,
  queryRequests,
  queryUnacknowledgedFeedback,
  queryWatchedPullRequests,
  reworkOf,
  settleRunningTickets,
  Store,
  type BotIdentity,
  type Fetch,
  type InstallationTokens,
  type PullRequestSnapshot,
  type Ticket,
  type WatchedPullRequest,
} from '@forge/shared';
import type { FrontierConfig, RepositoryConfig } from './config.ts';

interface GithubContext {
  fetch: Fetch;
  tokens: InstallationTokens;
  identity: (github: string) => Promise<BotIdentity>;
}

const readConfig = (env: NodeJS.ProcessEnv): FrontierConfig => {
  const configPath = env.FORGE_RUNTIME_CONFIG;
  if (configPath === undefined) {
    throw new Error('FORGE_RUNTIME_CONFIG is not set');
  }
  return JSON.parse(readFileSync(configPath, 'utf8')) as FrontierConfig;
};

const BOT_SUFFIX = '[bot]';

const watches = ({ on, grading }: RepositoryConfig): boolean =>
  on?.feedback !== undefined || on?.conflict !== undefined || grading === true;

const pollFrontier = async (
  store: Store,
  name: string,
  { github, autoApprove }: RepositoryConfig,
  { fetch, tokens }: GithubContext,
): Promise<boolean> => {
  let failed = false;
  try {
    const tickets = await queryFrontier(fetch, await tokens(github, 'read'), github);
    if (autoApprove === true) {
      const approved = await autoApproveTickets({
        fetch,
        token: () => tokens(github, 'write'),
        github,
        tickets,
        log: (line) => console.error(line),
      });
      for (const ticket of tickets) {
        if (approved.labelled.has(ticket.number)) ticket.forgeReady = true;
        if (approved.awaiting.has(ticket.number)) ticket.awaitingRedispatch = true;
      }
      if (approved.failed) failed = true;
    }
    const closed = await queryClosed(fetch, await tokens(github, 'read'), github);
    const requests = await queryRequests(fetch, await tokens(github, 'read'), github);
    store.frontier.replaceFrontier({
      repository: name,
      github,
      polledAt: new Date().toISOString(),
      tickets,
      closed,
      requests,
    });
  } catch (error) {
    const message = errorMessage(error);
    console.error(`${name}: ${message}`);
    store.frontier.recordFrontierError({
      repository: name,
      github,
      message,
      failedAt: new Date().toISOString(),
    });
    failed = true;
  }
  return !failed;
};

const checkRules = async (
  store: Store,
  name: string,
  { github, autoMerge }: RepositoryConfig,
  { fetch, tokens }: GithubContext,
): Promise<void> => {
  const failures = await checkBranchRules(fetch, github, {
    read: () => tokens(github, 'read'),
    administration: () => tokens(github, 'administration'),
  });
  const reviewerApp = autoMerge === true ? store.frontier.reviewerAppFailures(name) : [];
  store.frontier.recordBranchRules({ repository: name, github, failures, reviewerApp });
  if (failures.length + reviewerApp.length > 0) {
    console.error(`${name}: no new work, ${[...failures, ...reviewerApp].join('; ')}`);
  }
};

const refreshPullRequests = async (
  store: Store,
  name: string,
  { github }: RepositoryConfig,
  { fetch, tokens, identity }: GithubContext,
): Promise<boolean> => {
  const unsettled = store.workloads.unsettledPullRequests(name);
  if (unsettled.length === 0) return true;
  let email: string;
  try {
    email = (await identity(github)).email;
  } catch (error) {
    console.error(`${name}: could not refresh pull requests: ${errorMessage(error)}`);
    return false;
  }
  let refreshed = true;
  for (const { id, number } of unsettled) {
    try {
      const { state, settledAt, commitAuthors } = await queryPullRequest(
        fetch,
        await tokens(github, 'read'),
        github,
        number,
      );
      store.workloads.recordPullRequest(id, {
        state,
        settledAt,
        rework: reworkOf(commitAuthors, email),
      });
    } catch (error) {
      console.error(`${name}: could not refresh pull request #${number}: ${errorMessage(error)}`);
      refreshed = false;
    }
  }
  return refreshed;
};

const acknowledgeFeedback = async (
  name: string,
  github: string,
  watched: readonly WatchedPullRequest[],
  cursors: ReadonlyMap<number, string | null>,
  { fetch, tokens }: GithubContext,
): Promise<boolean> => {
  let acknowledged = true;
  for (const { number } of watched) {
    const where = `${name}#${number}`;
    let unacknowledged: Awaited<ReturnType<typeof queryUnacknowledgedFeedback>>;
    try {
      unacknowledged = await queryUnacknowledgedFeedback(
        fetch,
        await tokens(github, 'read'),
        github,
        number,
        cursors.get(number) ?? null,
      );
    } catch (error) {
      console.error(`${where}: could not read feedback to acknowledge: ${errorMessage(error)}`);
      acknowledged = false;
      continue;
    }
    for (const { id, url } of unacknowledged) {
      try {
        await addEyes(fetch, await tokens(github, 'reactions'), id, where);
      } catch (error) {
        console.error(`${where}: could not react to ${url}: ${errorMessage(error)}`);
        acknowledged = false;
      }
    }
  }
  return acknowledged;
};

const watchPullRequests = async (
  store: Store,
  name: string,
  repository: RepositoryConfig,
  context: GithubContext,
): Promise<{ watched: WatchedPullRequest[]; succeeded: boolean }> => {
  let watched: WatchedPullRequest[] = [];
  let succeeded = true;
  if (!watches(repository)) return { watched, succeeded };
  const { github, on } = repository;
  const { fetch, tokens, identity } = context;
  try {
    const { name: appName } = await identity(github);
    const login = appName.endsWith(BOT_SUFFIX) ? appName.slice(0, -BOT_SUFFIX.length) : appName;
    watched = await queryWatchedPullRequests(fetch, await tokens(github, 'read'), github, login);
    store.workloads.recordWatchedPullRequests(name, watched);
  } catch (error) {
    console.error(`${name}: could not poll watched pull requests: ${errorMessage(error)}`);
    succeeded = false;
  }
  if (
    on?.feedback !== undefined &&
    !(await acknowledgeFeedback(name, github, watched, store.workloads.feedbackCursors(name), context))
  ) {
    succeeded = false;
  }
  return { watched, succeeded };
};

const settleGradeOutcomes = async (
  store: Store,
  name: string,
  { github }: RepositoryConfig,
  { fetch, tokens }: GithubContext,
  watched: readonly WatchedPullRequest[],
  at: string,
): Promise<boolean> => {
  const snapshots = new Map<number, PullRequestSnapshot>();
  let settled = true;
  for (const grade of store.grades.openRiskGrades(name)) {
    const head = watched.find(({ number }) => number === grade.number)?.headSha;
    if (head === grade.headSha) continue;
    const workloadRunning = store.autoMerge.workloadRunning(name, grade.number, at);
    if (head !== undefined) {
      if (!workloadRunning) store.grades.settleRiskGrade(grade, 'superseded', at, head);
      continue;
    }
    try {
      let snapshot = snapshots.get(grade.number);
      if (snapshot === undefined) {
        snapshot = await queryPullRequest(fetch, await tokens(github, 'read'), github, grade.number);
        snapshots.set(grade.number, snapshot);
      }
      if (snapshot.headSha !== grade.headSha) {
        if (!workloadRunning) store.grades.settleRiskGrade(grade, 'superseded', at, snapshot.headSha);
      } else if (snapshot.state !== 'open') {
        store.grades.settleRiskGrade(grade, snapshot.state, at);
      }
    } catch (error) {
      console.error(`${name}#${grade.number}: could not settle the grade's outcome: ${errorMessage(error)}`);
      settled = false;
    }
  }
  return settled;
};

const writeLabels = async (
  store: Store,
  name: string,
  { github, on }: RepositoryConfig,
  { fetch, tokens }: GithubContext,
): Promise<boolean> => {
  let succeeded = true;
  try {
    await ensureLabels(fetch, await tokens(github, 'write'), github);
  } catch (error) {
    console.error(`${name}: could not ensure the forge labels: ${errorMessage(error)}`);
    succeeded = false;
  }
  if (
    on?.ticket !== undefined &&
    !(await settleRunningTickets({
      workloads: store.workloads,
      fetch,
      token: () => tokens(github, 'write'),
      repository: name,
      github,
      now: () => new Date().toISOString(),
      log: (line) => console.error(line),
    }))
  ) {
    succeeded = false;
  }
  return succeeded;
};

const sync = async (
  config: FrontierConfig,
  store: Store,
  context: GithubContext,
): Promise<number> => {
  const writes = Object.values(config.repositories).some(
    ({ on, autoApprove }) => on?.ticket !== undefined || autoApprove === true,
  );
  store.frontier.pruneFrontier(Object.keys(config.repositories));
  let failed = false;
  for (const [name, repository] of Object.entries(config.repositories)) {
    if (!(await pollFrontier(store, name, repository, context))) failed = true;
    await checkRules(store, name, repository, context);
    if (!(await refreshPullRequests(store, name, repository, context))) failed = true;
    const { watched, succeeded } = await watchPullRequests(store, name, repository, context);
    if (!succeeded) failed = true;
    const at = new Date().toISOString();
    if (!(await settleGradeOutcomes(store, name, repository, context, watched, at))) failed = true;
    if (writes && !(await writeLabels(store, name, repository, context))) failed = true;
  }
  return failed ? 1 : 0;
};

const printable = (line: string): string =>
  line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '');

const describeTicket = (ticket: Ticket): string[] => {
  const created = `created ${ticket.createdAt.slice(0, 10)}`;
  const spec =
    ticket.parent === null
      ? `no parent spec, ${created}`
      : `spec #${ticket.parent.number} ${ticket.parent.title}, ${created}`;
  return [
    `  #${ticket.number} ${ticket.title}`,
    `      ${ticket.url}`,
    `      ${spec}`,
  ];
};

const describeFrontier = (tickets: Ticket[]): string[] => {
  const frontier = tickets.filter((ticket) => !ticket.blocked && !ticket.forHuman);
  return frontier.length === 0
    ? ['  no tickets on the frontier']
    : frontier.toSorted(oldestFirst).flatMap(describeTicket);
};

const list = async (
  config: FrontierConfig,
  { fetch, tokens }: GithubContext,
): Promise<number> => {
  const groups: string[] = [];
  let failed = false;
  for (const [name, { github }] of Object.entries(config.repositories)) {
    let lines: string[];
    try {
      lines = describeFrontier(
        await queryFrontier(fetch, await tokens(github, 'read'), github),
      );
    } catch (error) {
      lines = [`  error: ${errorMessage(error)}`];
      failed = true;
    }
    groups.push([`${name} (${github})`, ...lines].map(printable).join('\n'));
  }
  console.log(groups.join('\n\n'));
  return failed ? 1 : 0;
};

export const main = async (
  argv: string[],
  env: NodeJS.ProcessEnv,
  fetch: Fetch,
): Promise<number> => {
  const command = argv[0];
  if (command !== 'sync' && command !== 'list') {
    throw new Error('usage: forge-frontier sync|list');
  }
  const config = readConfig(env);
  const identities = new Map<string, Promise<BotIdentity>>();
  const context: GithubContext = {
    fetch,
    tokens: installationTokens(env, fetch),
    identity: (github) => {
      const known = identities.get(github);
      if (known !== undefined) return known;
      const fetched = appIdentity(env, fetch, github);
      identities.set(github, fetched);
      return fetched;
    },
  };
  if (command === 'list') return list(config, context);
  const stateDir = env.FORGE_STATE_DIR;
  if (stateDir === undefined) {
    throw new Error('FORGE_STATE_DIR is not set');
  }
  const store = Store.open(join(stateDir, 'forge.db'));
  try {
    return await sync(config, store, context);
  } finally {
    store.close();
  }
};

if (import.meta.filename === process.argv[1]) {
  main(process.argv.slice(2), process.env, globalThis.fetch)
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(errorMessage(error));
      process.exit(1);
    });
}
