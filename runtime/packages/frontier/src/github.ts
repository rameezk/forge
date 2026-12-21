import type { BotIdentity, Fetch, InstallationTokens } from '@forge/shared';

export interface GithubContext {
  fetch: Fetch;
  tokens: InstallationTokens;
  identity: (github: string) => Promise<BotIdentity>;
}
