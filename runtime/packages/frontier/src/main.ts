import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  appIdentity,
  errorMessage,
  installationTokens,
  oldestFirst,
  queryFrontier,
  Store,
  type BotIdentity,
  type Fetch,
  type Ticket,
} from '@forge/shared';
import type { FrontierConfig } from './config.ts';
import type { GithubContext } from './github.ts';
import { sync } from './sync.ts';

const readConfig = (env: NodeJS.ProcessEnv): FrontierConfig => {
  const configPath = env.FORGE_RUNTIME_CONFIG;
  if (configPath === undefined) {
    throw new Error('FORGE_RUNTIME_CONFIG is not set');
  }
  return JSON.parse(readFileSync(configPath, 'utf8')) as FrontierConfig;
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
