import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import {
  errorMessage,
  type HarnessEvent,
  type HarnessOutput,
  type SkillLoadTracker,
  type ToolResultEvent,
} from '@forge/shared';
import type { ToolsConfig } from './environment.ts';
import { InFlightCalls } from './in-flight.ts';
import { spawnSandboxed, type Sandbox, type SandboxedProcess, type SandboxLayout } from './sandbox.ts';
import { startToolsSandbox } from './tools-sandbox.ts';

export const NON_JSON_EXCERPT_CHARS = 200;

const VERSION_TIMEOUT_MS = 10_000;

export const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

export const realCommand = (command: string): string => {
  const unresolved = (reason: string): Error =>
    new Error(`the harness command ${command} cannot be resolved: ${reason}`);
  if (!isAbsolute(command)) {
    throw unresolved('it is not an absolute path');
  }
  try {
    return realpathSync(command);
  } catch (cause) {
    throw unresolved(errorMessage(cause));
  }
};

const commandOutput = (
  command: string,
  args: string[],
  env: Record<string, string>,
): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(command, args, { env, timeout: VERSION_TIMEOUT_MS }, (error, stdout) =>
      error === null ? resolve(stdout.trim()) : reject(error),
    );
  });

export const versionOutput = async (
  command: string,
  env: Record<string, string>,
): Promise<string> =>
  commandOutput(realCommand(command), ['--version'], env).catch((cause: unknown) => {
    process.stderr.write(
      `could not read the harness version (${errorMessage(cause)}), so the workload's fingerprint records none\n`,
    );
    return '';
  });

export interface HarnessStream {
  events(lines: AsyncIterable<string>): AsyncIterable<HarnessEvent>;
  result(exitFailure: Error | null, calls: InFlightCalls): HarnessEvent;
  stderrLine?(line: string): HarnessOutput | null;
}

export interface HarnessProcessSpec {
  sandbox: Sandbox;
  workspace: { workDir: string; readOnlyPaths?: string[] };
  tools: {
    config: ToolsConfig;
    env: Record<string, string>;
    withheld: string[];
    writableDirs?: string[];
  };
  harness: {
    name: string;
    command: string;
    args: string[];
    env: NodeJS.ProcessEnv;
    writableDirs?: string[];
    readOnlyPaths?: string[];
    agentDir?: string;
    input?: string;
    layout?: SandboxLayout;
  };
  stream: HarnessStream;
  cutBy?: (result: ToolResultEvent) => boolean;
  skillLoads: SkillLoadTracker | null;
  prompt: string;
  stop: AbortSignal;
  alongside?: (process: SandboxedProcess) => Promise<void>;
}

const asError = (cause: unknown): Error => (cause instanceof Error ? cause : new Error(String(cause)));

export async function* runHarnessProcess({
  sandbox,
  workspace,
  tools,
  harness,
  stream,
  cutBy,
  skillLoads,
  prompt,
  stop,
  alongside,
}: HarnessProcessSpec): AsyncGenerator<HarnessOutput> {
  const calls = new InFlightCalls(cutBy);
  const promptLoad = skillLoads?.observePrompt(prompt) ?? null;
  if (promptLoad !== null) yield { type: 'skill_load', ...promptLoad };
  const toolsSandbox = startToolsSandbox({
    sandbox,
    tools: tools.config,
    workDir: workspace.workDir,
    ...(workspace.readOnlyPaths === undefined ? {} : { readOnlyPaths: workspace.readOnlyPaths }),
    ...(tools.writableDirs === undefined ? {} : { writableDirs: tools.writableDirs }),
    env: tools.env,
    withheld: tools.withheld,
  });
  try {
    await toolsSandbox.ready;
  } catch (cause) {
    await toolsSandbox.stop();
    yield stream.result(asError(cause), calls);
    return;
  }
  let reported: HarnessOutput | null = null;
  let announced = false;
  let spawned: SandboxedProcess;
  try {
    spawned = spawnSandboxed(sandbox, harness.command, harness.args, {
      name: harness.name,
      workDir: workspace.workDir,
      ...(harness.agentDir === undefined ? {} : { agentDir: harness.agentDir }),
      ...(harness.writableDirs === undefined ? {} : { writableDirs: harness.writableDirs }),
      readOnlyPaths: [...(harness.readOnlyPaths ?? []), ...(workspace.readOnlyPaths ?? [])],
      env: harness.env,
      broker: { dir: toolsSandbox.dir, role: 'workload' },
      ...(harness.input === undefined ? {} : { input: harness.input }),
      ...(harness.layout === undefined ? {} : { layout: harness.layout }),
      onStderrLine: (line) => {
        reported ??= stream.stderrLine?.(line) ?? null;
      },
    });
  } catch (cause) {
    await toolsSandbox.stop();
    throw cause;
  }
  const { child, stdout, exited } = spawned;
  stdout.on('error', () => undefined);
  let toolsFailure: Error | null = null;
  let running = true;
  void toolsSandbox.exited.then((failure) => {
    if (!running) return;
    toolsFailure = new Error(
      `the tools sandbox ended while the run was still going: ${failure?.message ?? 'its command broker exited'}`,
    );
    child.kill('SIGKILL');
  });
  const killOnStop = (): void => {
    child.kill('SIGKILL');
  };
  if (stop.aborted) killOnStop();
  stop.addEventListener('abort', killOnStop, { once: true });
  const sideFailure =
    alongside === undefined
      ? Promise.resolve(null)
      : alongside(spawned).then(
          () => null,
          (error: unknown) => {
            child.kill('SIGKILL');
            return { error };
          },
        );
  let outputEnded = false;
  const lines = createInterface({ input: stdout, crlfDelay: Infinity });
  const tracked = (async function* (): AsyncGenerator<string> {
    yield* lines;
    outputEnded = true;
  })();
  let eventsCompleted = false;
  let exitFailure: Error | null = null;
  let streamFailure: { error: unknown } | null = null;
  try {
    for await (const event of stream.events(tracked)) {
      calls.observe(event);
      const load = skillLoads?.observe(event) ?? null;
      if (load !== null) yield { type: 'skill_load', ...load };
      if (reported !== null && !announced) {
        announced = true;
        yield reported;
      }
      yield event;
    }
    eventsCompleted = true;
  } catch (error) {
    streamFailure = { error };
  } finally {
    stop.removeEventListener('abort', killOnStop);
    if (!eventsCompleted || !outputEnded) child.kill('SIGKILL');
    const harnessExit = await exited;
    running = false;
    await toolsSandbox.stop();
    exitFailure = toolsFailure ?? harnessExit;
    await sideFailure;
  }
  if (reported !== null && !announced) yield reported;
  if (streamFailure !== null) throw streamFailure.error;
  const failure = await sideFailure;
  if (failure !== null) throw failure.error;
  yield stream.result(exitFailure, calls);
}
