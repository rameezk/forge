import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PiHarness } from '../src/index.ts';
import type { SkillLoader } from '../src/pi-checkout.ts';
import { NO_SETUP, STANDING_INSTRUCTION, PI_EXTENSIONS, writeFakeBroker, writeFakeBwrap, writeFakePi } from './helpers.ts';

const noSkills: SkillLoader = () => ({ skills: [], diagnostics: [] });

const FIXTURES = join(import.meta.dirname, 'fixtures', 'pi');

test('given a request record sink that fails to write, when pi records a request, then the harness run fails with that error instead of leaving it unhandled', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-pi-'));
  const requests = join(dir, 'requests.jsonl');
  writeFileSync(requests, `${JSON.stringify({ type: 'request', body: {}, cacheMarkers: [] })}\n`);
  const harness = new PiHarness({
    command: writeFakePi(dir),
    openAgentDir: () => dir,
    extensions: PI_EXTENSIONS,
    tools: writeFakeBroker(dir),
    sandbox: {
      bwrap: writeFakeBwrap(dir, {
        record: join(dir, 'bwrap-call.json'),
        harnessEnv: {
          FAKE_PI_RECORD: join(dir, 'pi-call.json'),
          FAKE_PI_OUTPUT: join(FIXTURES, 'success.jsonl'),
          FAKE_PI_REQUESTS: requests,
          FAKE_PI_LINGER_MS: '500',
        },
      }),
      home: dir,
    },
    system: { PATH: process.env.PATH ?? '' },
    env: {},
    commandEnv: {},
    loadSkills: async () => noSkills,
  });

  await assert.rejects(async () => {
    for await (const _event of harness.open({ runId: 'run-1', model: 'z-ai/glm-5', listedModel: null }).run(
      {
        model: 'z-ai/glm-5',
        prompt: 'refine',
        workDir: dir,
        instruction: STANDING_INSTRUCTION,
      },
      {
        stop: new AbortController().signal,
        rawEvent: () => {},
        requestRecord: () => {
          throw new Error('no space left on device');
        },
      },
    )) {
    }
  }, /no space left on device/);
});

test('given a read of a skill file, when pi reports its result, then each skill load is emitted before the event that caused it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-pi-'));
  const root = join(dir, 'repo');
  const skillFile = join(root, '.claude', 'skills', 'work-on', 'SKILL.md');
  mkdirSync(dirname(skillFile), { recursive: true });
  writeFileSync(skillFile, `${'line\n'.repeat(9)}`);
  const harness = new PiHarness({
    command: writeFakePi(dir),
    openAgentDir: () => dir,
    extensions: PI_EXTENSIONS,
    tools: writeFakeBroker(dir),
    sandbox: {
      bwrap: writeFakeBwrap(dir, {
        record: join(dir, 'bwrap-call.json'),
        harnessEnv: {
          FAKE_PI_RECORD: join(dir, 'pi-call.json'),
          FAKE_PI_OUTPUT: join(FIXTURES, 'skill-loads.jsonl'),
        },
      }),
      home: dir,
    },
    system: { PATH: process.env.PATH ?? '' },
    env: {},
    commandEnv: {},
    loadSkills: async () => () => ({ skills: [{ name: 'work-on', filePath: skillFile }], diagnostics: [] }),
  });

  const types: string[] = [];
  const invocation = { model: 'z-ai/glm-5', prompt: 'review', workDir: dir, instruction: STANDING_INSTRUCTION, checkout: { root } };
  const run = harness.open({ runId: 'run-1', model: 'z-ai/glm-5', listedModel: null });
  await run.prepare(invocation, NO_SETUP);
  for await (const event of run.run(
    invocation,
    { stop: new AbortController().signal, rawEvent: () => {}, requestRecord: () => {} },
  )) {
    types.push(event.type === 'tool_call' ? `call:${event.name}` : event.type);
  }

  const result = types.indexOf('tool_result');
  assert.deepEqual(types.slice(result - 2, result + 1), [
    'call:read',
    'skill_load',
    'tool_result',
  ]);
});
