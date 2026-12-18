import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage, installationTokens, Store, type Fetch } from '@forge/shared';
import { githubCloneUrl, trackPullRequestSizes, type CloneUrl } from './pr-size.ts';
import type { RuntimeConfig } from './config.ts';

export interface PassSeams {
  cloneUrl?: CloneUrl;
  now?: () => string;
}

export const main = async (
  env: NodeJS.ProcessEnv,
  fetch: Fetch,
  { cloneUrl = githubCloneUrl, now = () => new Date().toISOString() }: PassSeams = {},
): Promise<number> => {
  const stateDir = env.FORGE_STATE_DIR;
  if (stateDir === undefined) {
    throw new Error('FORGE_STATE_DIR is not set');
  }
  const configPath = env.FORGE_RUNTIME_CONFIG;
  if (configPath === undefined) {
    throw new Error('FORGE_RUNTIME_CONFIG is not set');
  }
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as RuntimeConfig;
  const repositories = Object.fromEntries(
    Object.entries(config.repositories ?? {}).map(([name, { github, trackReviewableSize, testDataPaths }]) => [
      name,
      { github, track: trackReviewableSize !== false, testDataPaths: testDataPaths ?? [] },
    ]),
  );
  if (Object.keys(repositories).length === 0) return 0;

  const store = Store.open(join(stateDir, 'forge.db'));
  try {
    const measured = await trackPullRequestSizes({
      sizes: store.pullRequestSizes,
      workloads: store.workloads,
      fetch,
      tokens: installationTokens(env, fetch),
      repositories,
      stateDir,
      cloneUrl,
      now,
      log: (line) => process.stderr.write(`${line}\n`),
    });
    return measured ? 0 : 1;
  } finally {
    store.close();
  }
};

if (import.meta.filename === process.argv[1]) {
  main(process.env, globalThis.fetch)
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(errorMessage(error));
      process.exit(1);
    });
}
