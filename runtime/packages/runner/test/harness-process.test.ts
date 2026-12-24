import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillLoadTracker, type HarnessEvent, type HarnessOutput, type ToolResultEvent } from '@forge/shared';
import {
  runHarnessProcess,
  type HarnessProcessSpec,
  type HarnessStream,
} from '../src/harness-process.ts';
import type { InFlightCall, InFlightCalls } from '../src/in-flight.ts';
import { SignalDeath } from '../src/sandbox.ts';
import { isAlive, writeFakeBroker, writeFakeBwrap, type BwrapCall } from './helpers.ts';

const STAND_IN = `#!${process.execPath}
import { writeFileSync } from 'node:fs';
const env = process.env;
writeFileSync(env.STAND_IN_RECORD, JSON.stringify({ pid: process.pid }));
if (env.STAND_IN_STDERR) process.stderr.write(env.STAND_IN_STDERR + '\\n');
if (env.STAND_IN_STDOUT_DELAY_MS) await new Promise((resolve) => setTimeout(resolve, Number(env.STAND_IN_STDOUT_DELAY_MS)));
for (const line of JSON.parse(env.STAND_IN_LINES ?? '[]')) process.stdout.write(line + '\\n');
if (env.STAND_IN_STDERR_LAST) process.stderr.write(env.STAND_IN_STDERR_LAST + '\\n');
process.exitCode = Number(env.STAND_IN_EXIT ?? '0');
if (env.STAND_IN_CLOSE_STDOUT) process.stdout.end();
if (env.STAND_IN_LINGER_MS) setTimeout(() => {}, Number(env.STAND_IN_LINGER_MS));
process.on('exit', (code) => writeFileSync(Number(env.FAKE_BWRAP_STATUS_FD), JSON.stringify({ 'exit-code': code }) + '\\n'));
`;

const toolCall = (id: string, name = 'bash'): HarnessEvent => ({
  type: 'tool_call',
  id,
  name,
  arguments: {},
});

const toolResult = (id: string): HarnessEvent => ({
  type: 'tool_result',
  id,
  isError: false,
  text: 'done',
});

interface Handed {
  failure: Error | null;
  call: InFlightCall | null;
}

interface StreamBehaviour {
  endsAfterFirstEvent?: boolean;
  throwsOnFirstEvent?: Error;
  throwsAfterOutputEnds?: Error;
}

class TestStream implements HarnessStream {
  handed: Handed | null = null;
  readonly #behaviour: StreamBehaviour;

  constructor(behaviour: StreamBehaviour = {}) {
    this.#behaviour = behaviour;
  }

  stderrLine(line: string): HarnessOutput | null {
    return line.startsWith('model:') ? { type: 'unrecognized_model', model: line.slice(6) } : null;
  }

  async *events(lines: AsyncIterable<string>): AsyncIterable<HarnessEvent> {
    for await (const line of lines) {
      if (this.#behaviour.throwsOnFirstEvent !== undefined) throw this.#behaviour.throwsOnFirstEvent;
      yield JSON.parse(line) as HarnessEvent;
      if (this.#behaviour.endsAfterFirstEvent === true) return;
    }
    if (this.#behaviour.throwsAfterOutputEnds !== undefined) throw this.#behaviour.throwsAfterOutputEnds;
  }

  result(failure: Error | null, calls: InFlightCalls): HarnessEvent {
    this.handed = { failure, call: calls.latest() };
    return {
      type: 'result',
      status: failure === null ? 'success' : 'error',
      sessionId: null,
      error: failure?.message ?? null,
    };
  }
}

interface Scenario {
  events?: HarnessEvent[];
  exit?: number;
  brokerFailsToStart?: boolean;
  brokerDies?: boolean;
  lingerMs?: number;
  closesStdout?: boolean;
  stop?: 'before' | 'during';
  stream?: StreamBehaviour;
  spawnFails?: boolean;
  alongsideRejects?: Error;
  skill?: boolean;
  stderr?: string;
  stderrLast?: string;
  stopsAfterFirstEvent?: boolean;
  readOnlyPaths?: string[];
  harnessReadOnlyPaths?: string[];
  cutBy?: (result: ToolResultEvent) => boolean;
}

interface Outcome {
  outputs: HarnessOutput[];
  thrown: unknown;
  handed: Handed | null;
  harness: BwrapCall | null;
  tools: BwrapCall;
  harnessPid: number | null;
  brokerDirGone: boolean;
}

const brokerDirOf = (tools: BwrapCall): string =>
  tools.argv[tools.argv.indexOf('/run/forge-tools') - 1] ?? '';

const run = async ({
  events = [],
  exit = 0,
  brokerFailsToStart = false,
  brokerDies = false,
  lingerMs,
  closesStdout = false,
  stop,
  stream: behaviour,
  spawnFails = false,
  alongsideRejects,
  skill,
  stderr,
  stderrLast,
  stopsAfterFirstEvent = false,
  readOnlyPaths,
  harnessReadOnlyPaths,
  cutBy,
}: Scenario): Promise<Outcome> => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-harness-process-'));
  if (brokerFailsToStart) writeFileSync(join(dir, 'broker-fails-to-start'), '');
  if (brokerDies) writeFileSync(join(dir, 'broker-dies'), '');
  const stopper = new AbortController();
  if (stop === 'before') stopper.abort();
  if (stop === 'during') setTimeout(() => stopper.abort(), 400);
  const standIn = join(dir, 'stand-in.mjs');
  writeFileSync(standIn, STAND_IN);
  chmodSync(standIn, 0o755);
  const bwrapRecord = join(dir, 'bwrap.json');
  const stream = new TestStream(behaviour);
  const spec: HarnessProcessSpec = {
    sandbox: { bwrap: writeFakeBwrap(dir, { record: bwrapRecord, harnessEnv: {} }), home: '/home/forge' },
    workspace: { workDir: dir, ...(readOnlyPaths === undefined ? {} : { readOnlyPaths }) },
    tools: { config: writeFakeBroker(dir), env: {}, withheld: [] },
    harness: {
      name: 'stand-in',
      command: standIn,
      args: [],
      ...(harnessReadOnlyPaths === undefined ? {} : { readOnlyPaths: harnessReadOnlyPaths }),
      env: {
        STAND_IN_RECORD: join(dir, 'stand-in.json'),
        STAND_IN_LINES: JSON.stringify(events.map((event) => JSON.stringify(event))),
        STAND_IN_EXIT: String(exit),
        ...(stderrLast === undefined ? {} : { STAND_IN_STDERR_LAST: stderrLast }),
        ...(stderr === undefined ? {} : { STAND_IN_STDERR: stderr, STAND_IN_STDOUT_DELAY_MS: '300' }),
        ...(spawnFails ? { UNSPAWNABLE: 'a\0b' } : {}),
        ...(closesStdout ? { STAND_IN_CLOSE_STDOUT: '1' } : {}),
        ...(lingerMs === undefined ? {} : { STAND_IN_LINGER_MS: String(lingerMs) }),
      },
    },
    stream,
    ...(cutBy === undefined ? {} : { cutBy }),
    ...(alongsideRejects === undefined
      ? {}
      : {
          alongside: async () => {
            await new Promise((resolve) => setTimeout(resolve, 300));
            throw alongsideRejects;
          },
        }),
    skillLoads:
      skill === undefined
        ? null
        : new SkillLoadTracker({
            root: '/checkout',
            skills: new Map([['work-on', ['/checkout/.claude/skills/work-on/SKILL.md']]]),
            skillLines: new Map([['/checkout/.claude/skills/work-on/SKILL.md', 3]]),
          }),
    prompt: skill === undefined ? 'go' : '/work-on go',
    stop: stopper.signal,
  };
  const outputs: HarnessOutput[] = [];
  let thrown: unknown = null;
  try {
    for await (const output of runHarnessProcess(spec)) {
      outputs.push(output);
      if (stopsAfterFirstEvent && outputs.length === 2) break;
    }
  } catch (error) {
    thrown = error;
  }
  const recorded = (path: string): BwrapCall | null =>
    existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as BwrapCall) : null;
  const tools = recorded(`${bwrapRecord}.tools`);
  assert.ok(tools);
  const pidFile = join(dir, 'stand-in.json');
  return {
    outputs,
    thrown,
    handed: stream.handed,
    harness: recorded(bwrapRecord),
    tools,
    harnessPid: existsSync(pidFile) ? (JSON.parse(readFileSync(pidFile, 'utf8')) as { pid: number }).pid : null,
    brokerDirGone: !existsSync(brokerDirOf(tools)),
  };
};

test('given a command broker that ends before it is ready, when the harness process runs, then the harness never starts, the tools sandbox is stopped, and the result names the tools sandbox ending before its broker was ready', async () => {
  const { outputs, harness, brokerDirGone, handed } = await run({ brokerFailsToStart: true });

  assert.equal(harness, null);
  assert.equal(brokerDirGone, true);
  assert.match(handed?.failure?.message ?? '', /^the tools sandbox ended before its command broker was ready: .*137/);
  assert.equal(outputs.at(-1)?.type, 'result');
});

test('given a harness that exits with a non-zero code, when the harness process runs, then the result is handed that exit failure after all events', async () => {
  const { outputs, handed } = await run({ events: [toolCall('t1'), toolResult('t1')], exit: 3 });

  assert.equal(handed?.failure?.message, 'stand-in exited with code 3');
  assert.deepEqual(
    outputs.map((output) => output.type),
    ['tool_call', 'tool_result', 'result'],
  );
});

test('given a harness that dies from SIGTERM after a tool call and before its result, when the harness process runs, then the result is handed the signal and that tool call', async () => {
  const { handed } = await run({ events: [toolCall('t1')], exit: 143 });

  assert.ok(handed?.failure instanceof SignalDeath);
  assert.equal(handed.failure.signal, 'SIGTERM');
  assert.deepEqual(handed.call, { id: 't1', name: 'bash' });
});

test('given a harness that dies from SIGKILL after a tool call\'s result, when the harness process runs, then the result is handed the signal and no tool call', async () => {
  const { handed } = await run({ events: [toolCall('t1'), toolResult('t1')], exit: 137 });

  assert.ok(handed?.failure instanceof SignalDeath);
  assert.equal(handed.failure.signal, 'SIGKILL');
  assert.equal(handed.call, null);
});

test('given a harness that dies from SIGKILL after a tool result the cut rule marks as cut short, when the harness process runs, then the result is handed the signal and that call', async () => {
  const { handed } = await run({
    events: [toolCall('t1'), toolResult('t1')],
    exit: 137,
    cutBy: ({ id }) => id === 't1',
  });

  assert.ok(handed?.failure instanceof SignalDeath);
  assert.deepEqual(handed.call, { id: 't1', name: 'bash' });
});

test('given a harness whose stderr reports the same thing twice, when the harness process runs, then the report is yielded once, ahead of the events', async () => {
  const { outputs } = await run({ events: [toolCall('t1')], stderr: 'model:x\nmodel:x' });

  assert.deepEqual(
    outputs.map((output) => output.type),
    ['unrecognized_model', 'tool_call', 'result'],
  );
});

test('given a harness whose stderr reports something and whose event stream then fails, when the harness process runs, then the report is still yielded and the failure is still thrown', async () => {
  const failure = new Error('stream broke');
  const { outputs, thrown } = await run({
    events: [toolCall('t1')],
    stderr: 'model:x',
    stream: { throwsAfterOutputEnds: failure },
  });

  assert.equal(thrown, failure);
  assert.deepEqual(outputs.map((output) => output.type), ['unrecognized_model', 'tool_call']);
});

test('given a harness whose stderr reports something before its first event and a consumer that stops after that event, when the harness process runs, then the report was yielded ahead of the event', async () => {
  const { outputs } = await run({ events: [toolCall('t1'), toolResult('t1')], stderr: 'model:x', stopsAfterFirstEvent: true });

  assert.deepEqual(
    outputs.map((output) => output.type),
    ['unrecognized_model', 'tool_call'],
  );
});

test('given a harness whose stderr reports something only after its last event, when the harness process runs, then the report is yielded after the events and before the result, or before the failure thrown', async () => {
  const completed = await run({ events: [toolCall('t1')], stderrLast: 'model:x' });
  const failure = new Error('stream broke');
  const failed = await run({
    events: [toolCall('t1')],
    stderrLast: 'model:x',
    stream: { throwsAfterOutputEnds: failure },
  });

  assert.deepEqual(
    completed.outputs.map((output) => output.type),
    ['tool_call', 'unrecognized_model', 'result'],
  );
  assert.equal(failed.thrown, failure);
  assert.deepEqual(failed.outputs.map((output) => output.type), ['tool_call', 'unrecognized_model']);
});

const stoppedHarness = ({ harnessPid }: Outcome): boolean => harnessPid === null || !isAlive(harnessPid);

test('given a harness still running and a tools sandbox that ends, when the harness process runs, then the harness is killed and the result names the tools sandbox ending while the run was still going', { timeout: 10_000 }, async () => {
  const outcome = await run({ brokerDies: true, lingerMs: 20_000 });

  assert.match(
    outcome.handed?.failure?.message ?? '',
    /^the tools sandbox ended while the run was still going: .*137/,
  );
  assert.equal(stoppedHarness(outcome), true);
  assert.equal(outcome.brokerDirGone, true);
});

test('given a running harness, when stop is signalled, then the harness is killed, the tools sandbox stopped, and a result is yielded', { timeout: 10_000 }, async () => {
  const outcome = await run({ lingerMs: 20_000, stop: 'during' });

  assert.equal(outcome.outputs.at(-1)?.type, 'result');
  assert.equal(stoppedHarness(outcome), true);
  assert.equal(outcome.brokerDirGone, true);
});

test('given a stop already signalled before the spawn, when the harness process runs, then the harness is killed, the tools sandbox stopped, and a result is yielded', { timeout: 10_000 }, async () => {
  const outcome = await run({ lingerMs: 20_000, stop: 'before' });

  assert.equal(outcome.outputs.at(-1)?.type, 'result');
  assert.equal(stoppedHarness(outcome), true);
  assert.equal(outcome.brokerDirGone, true);
});

test('given a stream whose events finish before stdout ends and a harness that lingers, when the harness process runs, then the harness is killed, the tools sandbox stopped, and the result yielded', { timeout: 10_000 }, async () => {
  const outcome = await run({
    events: [toolCall('t1'), toolCall('t2')],
    lingerMs: 20_000,
    stream: { endsAfterFirstEvent: true },
  });

  assert.equal(outcome.outputs.at(-1)?.type, 'result');
  assert.equal(stoppedHarness(outcome), true);
  assert.equal(outcome.brokerDirGone, true);
});

test('given a stream whose events throw, when the harness process runs, then the harness is killed, the tools sandbox stopped, and the error rethrown', { timeout: 10_000 }, async () => {
  const failure = new Error('the stream broke');

  const outcome = await run({
    events: [toolCall('t1')],
    lingerMs: 20_000,
    stream: { throwsOnFirstEvent: failure },
  });

  assert.equal(outcome.thrown, failure);
  assert.equal(stoppedHarness(outcome), true);
  assert.equal(outcome.brokerDirGone, true);
});

test('given an alongside task that rejects while the harness runs, when the harness process runs, then the harness is killed, everything torn down, and that error thrown', { timeout: 10_000 }, async () => {
  const failure = new Error('the side task failed');

  const outcome = await run({ lingerMs: 20_000, alongsideRejects: failure });

  assert.equal(outcome.thrown, failure);
  assert.equal(stoppedHarness(outcome), true);
  assert.equal(outcome.brokerDirGone, true);
});

test('given a harness spawn that throws, when the harness process runs, then the tools sandbox is stopped and the error rethrown', { timeout: 10_000 }, async () => {
  const outcome = await run({ spawnFails: true });

  assert.ok(outcome.thrown instanceof Error);
  assert.equal(outcome.harness, null);
  assert.equal(outcome.brokerDirGone, true);
});

const readsSkill = (id: string): HarnessEvent => ({
  type: 'tool_call',
  id,
  name: 'read',
  arguments: { path: '/checkout/.claude/skills/work-on/SKILL.md' },
});

test('given a prompt that loads a skill and events that read skill files, when the harness process runs, then the prompt\'s load comes first and each load is yielded before the event that caused it', async () => {
  const { outputs } = await run({
    skill: true,
    events: [readsSkill('r1'), toolResult('r1')],
  });

  assert.deepEqual(
    outputs.map((output) => output.type),
    ['skill_load', 'skill_load', 'tool_call', 'skill_load', 'tool_result', 'result'],
  );
});

const readOnlyBinds = ({ argv }: BwrapCall): string[] =>
  argv.flatMap((arg, index) =>
    argv[index - 1] === '--ro-bind' && argv[index + 1] === arg ? [arg] : [],
  );

test('given read-only paths in the workspace and an extra read-only path for the harness, when the harness process runs, then both sandboxes get the workspace\'s paths and only the harness gets the extra one', async () => {
  const { harness, tools } = await run({
    readOnlyPaths: ['/shared/docs'],
    harnessReadOnlyPaths: ['/harness/owned'],
  });

  assert.ok(harness);
  assert.ok(readOnlyBinds(tools).includes('/shared/docs'));
  assert.ok(readOnlyBinds(harness).includes('/shared/docs'));
  assert.ok(readOnlyBinds(harness).includes('/harness/owned'));
  assert.ok(!readOnlyBinds(tools).includes('/harness/owned'));
});

test('given a stream whose events throw after stdout has ended and a harness that lingers, when the harness process runs, then the harness is killed, the tools sandbox stopped, and the error rethrown', { timeout: 10_000 }, async () => {
  const failure = new Error('the stream broke at its end');

  const outcome = await run({
    events: [toolCall('t1')],
    lingerMs: 20_000,
    closesStdout: true,
    stream: { throwsAfterOutputEnds: failure },
  });

  assert.equal(outcome.thrown, failure);
  assert.equal(stoppedHarness(outcome), true);
  assert.equal(outcome.brokerDirGone, true);
});
