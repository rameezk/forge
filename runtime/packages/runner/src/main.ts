import { mkdirSync } from 'node:fs';
import { resolveWorker } from './config.ts';
import { diskReadingOf, requireRoomForWork, type DiskReading } from '@forge/shared';
import { MANUAL_INSTRUCTION } from './prompts.ts';
import { launchWorkload, readRuntimeConfig, stateDirOf } from './workload.ts';

export const main = async (
  argv: string[],
  env: NodeJS.ProcessEnv,
  disk?: DiskReading,
): Promise<number> => {
  const name = argv[0];
  if (name === undefined) {
    throw new Error('usage: run <worker>');
  }

  const config = readRuntimeConfig(env);
  requireRoomForWork(disk ?? diskReadingOf(stateDirOf(env)));
  const { run } = await launchWorkload({
    config,
    worker: resolveWorker(config, name),
    env,
    openWorkspace: (workDir) => {
      mkdirSync(workDir, { recursive: true });
      return { workDir, instruction: MANUAL_INSTRUCTION };
    },
  });
  return run.status === 'error' || run.status === 'exceeded' ? 1 : 0;
};

if (import.meta.filename === process.argv[1]) {
  main(process.argv.slice(2), process.env)
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
