import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, errorMessage, workloadReadingOf, type RunRecord, type RunTicket, type WorkloadReading } from '@forge/shared';
import { setupTimeoutOf, sharedMemoryMaxOf, type RuntimeConfig } from './config.ts';
import type { Worker, Workspace } from './harness.ts';
import { withContext } from './prompts.ts';
import { resourceNote, thisBox, type Box } from './resources.ts';
import { stateDirOf } from './environment.ts';
import { builtInHarnesses, harnessFor, type HarnessRegistry } from './harnesses.ts';
import {
  openRouterBaseUrl,
  openRouterModel,
  type LookUpModel,
} from './openrouter.ts';
import { providerSpec, type Provider } from './provider.ts';
import { anthropicModel } from './anthropic-models.ts';
import { JsonLinesFile, transcriptPolicy } from './transcript.ts';
import { runWorkload } from './runner.ts';
import type { Setup } from './setup.ts';

export {
  absolutePath,
  sandboxOf,
  stateDirOf,
  systemEnvironment,
} from './environment.ts';

export const readRuntimeConfig = (env: NodeJS.ProcessEnv): RuntimeConfig => {
  const configPath = env.FORGE_RUNTIME_CONFIG;
  if (configPath === undefined) {
    throw new Error('FORGE_RUNTIME_CONFIG is not set');
  }
  return JSON.parse(readFileSync(configPath, 'utf8')) as RuntimeConfig;
};

const modelLookUpFor = (
  provider: Provider,
  env: NodeJS.ProcessEnv,
): LookUpModel => {
  switch (provider) {
    case 'openrouter':
      return openRouterModel(openRouterBaseUrl(env));
    case 'anthropic':
      return anthropicModel(openRouterModel(openRouterBaseUrl(env)));
  }
};

export interface LaunchOptions {
  config: RuntimeConfig;
  worker: Worker;
  env: NodeJS.ProcessEnv;
  openWorkspace: (workDir: string, setup: Setup) => Workspace | Promise<Workspace>;
  harnessEnv?: Record<string, string>;
  harnesses?: HarnessRegistry;
  ticket?: RunTicket;
  secrets?: () => readonly string[];
  runId?: string;
  box?: Box;
  reading?: WorkloadReading;
  log?: (line: string) => void;
}

export interface LaunchResult {
  run: RunRecord;
  finalMessage: string | null;
  cause: unknown;
}

const endLine = (
  run: RunRecord,
  cause: unknown,
  redact: (text: string) => string,
): string => {
  const head = `run ${run.id.slice(0, 8)} (${run.worker}) ended ${run.status}`;
  if (run.status !== 'error' && run.status !== 'exceeded' && run.status !== 'interrupted') {
    return head;
  }
  const recorded = run.error ?? '';
  const reason =
    recorded === '' && cause !== null ? redact(errorMessage(cause)) : recorded;
  return `${head}: ${reason}`;
};

export const launchWorkload = async ({
  config,
  worker,
  env,
  openWorkspace,
  harnessEnv = {},
  harnesses = builtInHarnesses,
  ticket,
  secrets = () => [],
  runId = randomUUID(),
  box = thisBox(),
  reading = workloadReadingOf(),
  log = console.error,
}: LaunchOptions): Promise<LaunchResult> => {
  const stateDir = stateDirOf(env);
  const harnessConfig = Object.hasOwn(config.harnesses, worker.harness)
    ? config.harnesses[worker.harness]
    : undefined;
  if (harnessConfig === undefined) {
    throw new Error(`unsupported harness '${worker.harness}'`);
  }
  const told: Worker = {
    ...worker,
    prompt: withContext(worker.prompt, resourceNote(sharedMemoryMaxOf(config), box)),
    promptTemplate: worker.promptTemplate ?? worker.prompt,
  };
  const harness = harnessFor(harnesses, {
    name: worker.harness,
    config: harnessConfig,
    worker: told,
    env,
    harnessEnv,
    stateDir,
  });
  const lookUpModel = modelLookUpFor(worker.provider, env);

  const transcriptsDir = join(stateDir, 'transcripts');
  mkdirSync(transcriptsDir, { recursive: true });
  const workDirs = join(stateDir, 'work');
  mkdirSync(workDirs, { recursive: true });
  const store = Store.open(join(stateDir, 'forge.db'));

  const runSecrets = (): readonly string[] => [
    env[providerSpec(worker.provider).credentialEnv] ?? '',
    ...secrets(),
  ];

  try {
    const { id, finalMessage, cause } = await runWorkload({
      runs: store.runs,
      harness,
      worker: told,
      openTranscript: (runId) => JsonLinesFile.transcript(transcriptsDir, runId),
      openRawEvents: (runId) => JsonLinesFile.rawEvents(transcriptsDir, runId),
      openRequestRecord: (runId) =>
        JsonLinesFile.requestRecord(transcriptsDir, runId),
      openWorkspace: (runId, setup) => openWorkspace(join(workDirs, runId), setup),
      setupTimeoutSeconds: setupTimeoutOf(config),
      now: () => new Date().toISOString(),
      newId: () => runId,
      lookUpModel,
      secrets: runSecrets,
      reading,
      forgeGitSha: env.FORGE_GIT_SHA === undefined || env.FORGE_GIT_SHA === '' ? null : env.FORGE_GIT_SHA,
      ...(ticket === undefined ? {} : { ticket }),
    });
    const run = store.runs.getRun(id);
    if (run === undefined) throw new Error(`run ${id} was not recorded`);
    log(endLine(run, cause, transcriptPolicy(runSecrets).redact));
    return { run, finalMessage, cause };
  } finally {
    store.close();
  }
};
