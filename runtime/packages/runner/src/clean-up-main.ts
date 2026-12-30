import { join } from 'node:path';
import { errorMessage, Store } from '@forge/shared';
import { diskReadingOf } from './disk.ts';
import { cleanUpRunDirectories, type CleanUp } from './run-directories.ts';
import { stateDirOf } from './workload.ts';

export type CleanUpSeams = Partial<Pick<CleanUp, 'disk' | 'log' | 'remove'>>;

export const main = async (
  env: NodeJS.ProcessEnv,
  { disk, log = (line) => process.stderr.write(`${line}\n`), remove }: CleanUpSeams = {},
): Promise<number> => {
  const stateDir = stateDirOf(env);
  const store = Store.open(join(stateDir, 'forge.db'));
  try {
    const now = (): string => new Date().toISOString();
    return cleanUpRunDirectories({ store, stateDir, disk: disk ?? diskReadingOf(stateDir), now, log, remove }) ? 0 : 1;
  } finally {
    store.close();
  }
};

if (import.meta.filename === process.argv[1]) {
  main(process.env)
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(errorMessage(error));
      process.exit(1);
    });
}
