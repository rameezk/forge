import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type RunRecord } from '@forge/shared';
import { main as cleanUp, type CleanUpSeams } from '../src/clean-up-main.ts';
import { sampleRun } from '../../shared/test/store/support.ts';
import { startedDispatch } from './helpers.ts';

const AT = '2026-12-30T10:00:00.000Z';
const PULL = { repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/pull/7' };

const box = () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-clean-up-'));
  const store = Store.open(join(stateDir, 'forge.db'));
  const transcripts = join(stateDir, 'transcripts');
  mkdirSync(transcripts);
  const runDirectory = (id: string): string => join(stateDir, 'work', id);
  const record = (id: string, overrides: Partial<RunRecord> = {}): void => {
    store.runs.insertRun(sampleRun({ id, transcriptRef: `${id}.jsonl`, ...overrides }));
    mkdirSync(join(runDirectory(id), 'node_modules'), { recursive: true });
    writeFileSync(join(runDirectory(id), 'node_modules', 'installed'), id);
    writeFileSync(join(transcripts, `${id}.jsonl`), 'turn');
    writeFileSync(join(transcripts, `${id}.requests.jsonl`), 'request');
  };
  return {
    stateDir,
    store,
    runDirectory,
    record,
    dispatch: (id: string, number: number): number => startedDispatch(store, 'forge', number, id, AT),
    landedDispatch: (id: string, number: number): void => {
      const dispatchId = startedDispatch(store, 'forge', number, id, AT);
      store.workloads.endDispatch(dispatchId, { state: 'done', pullRequest: PULL }, AT);
    },
    remaining: (): string[] => readdirSync(join(stateDir, 'work')).toSorted(),
    cleanUp: (seams?: CleanUpSeams) => cleanUp({ FORGE_STATE_DIR: stateDir }, seams),
  };
};

test('the run directories of a landed dispatch, revision and conflict resolution are deleted whole, and their transcripts and the records beside them are kept', async () => {
  const forge = box();
  forge.record('dispatched');
  forge.record('revised');
  forge.record('resolved');
  forge.landedDispatch('dispatched', 1);
  const { workloads } = forge.store;
  const revision = workloads.startRevision(PULL, [1], 'revised', AT, 9);
  assert.ok('started' in revision);
  workloads.endRevision(revision.started, 'done', AT);
  const resolution = workloads.startConflictResolution(PULL, [1], 'resolved', AT, 9, { headSha: 'a', defaultSha: 'b' });
  assert.ok('started' in resolution);
  workloads.endConflictResolution(resolution.started, 'done', AT);

  assert.equal(await forge.cleanUp(), 0);

  assert.deepEqual(forge.remaining(), []);
  assert.equal(readdirSync(join(forge.stateDir, 'transcripts')).length, 6);
  assert.ok(existsSync(join(forge.stateDir, 'transcripts', 'revised.requests.jsonl')));
});

test('a running workload, one with no outcome recorded yet, a failed one and a run with no outcome keep their run directories', async () => {
  const forge = box();
  forge.record('landed');
  forge.record('running', { status: 'running', endTime: null });
  forge.record('unsettled');
  forge.record('failed');
  forge.record('manual');
  forge.landedDispatch('landed', 1);
  forge.landedDispatch('running', 2);
  forge.dispatch('unsettled', 3);
  forge.store.workloads.endDispatch(forge.dispatch('failed', 4), { state: 'failed', reason: 'check-failed', detail: null }, AT);

  assert.equal(await forge.cleanUp(), 0);

  assert.deepEqual(forge.remaining(), ['failed', 'manual', 'running', 'unsettled']);
});

test('a landed run directory is kept while a diagnosis of its run is running', async () => {
  const forge = box();
  forge.record('diagnosed');
  forge.landedDispatch('diagnosed', 1);
  forge.store.diagnoses.startDiagnosis('diagnosed', 'diagnosis', new Date().toISOString());

  assert.equal(await forge.cleanUp(), 0);

  assert.deepEqual(forge.remaining(), ['diagnosed']);
});

test('a landed run directory holding read-only folders is deleted, and nothing a link in it points at is touched', async () => {
  const forge = box();
  forge.record('vendored');
  forge.landedDispatch('vendored', 1);
  const outside = mkdtempSync(join(tmpdir(), 'forge-outside-'));
  writeFileSync(join(outside, 'kept'), 'kept');
  chmodSync(outside, 0o555);
  const cache = join(forge.runDirectory('vendored'), 'cache');
  const module = join(cache, 'module');
  mkdirSync(module, { recursive: true });
  writeFileSync(join(module, 'source'), 'vendored');
  symlinkSync(outside, join(module, 'link'));
  chmodSync(module, 0o555);
  chmodSync(cache, 0o000);

  assert.equal(await forge.cleanUp(), 0);

  assert.deepEqual(forge.remaining(), []);
  assert.equal(statSync(outside).mode & 0o777, 0o555);
  assert.ok(existsSync(join(outside, 'kept')));
});

test('a diagnosis that starts while the clean-up is deleting keeps the run directory it reads', async () => {
  const forge = box();
  forge.record('a-first');
  forge.record('b-diagnosed');
  forge.landedDispatch('a-first', 1);
  forge.landedDispatch('b-diagnosed', 2);

  const code = await forge.cleanUp({
    remove: (directory) => {
      if (directory.endsWith('a-first')) {
        forge.store.diagnoses.startDiagnosis('b-diagnosed', 'diagnosis', new Date().toISOString());
      }
      rmSync(directory, { recursive: true });
    },
  });

  assert.equal(code, 0);
  assert.deepEqual(forge.remaining(), ['b-diagnosed']);
});

test('a run directory that cannot be deleted is reported, fails the clean-up and does not keep the others', async () => {
  const forge = box();
  forge.record('a-stuck');
  forge.record('b-landed');
  forge.landedDispatch('a-stuck', 1);
  forge.landedDispatch('b-landed', 2);
  const reported: string[] = [];

  const code = await forge.cleanUp({
    remove: (directory) => {
      if (directory.endsWith('a-stuck')) throw new Error('resource busy');
      rmSync(directory, { recursive: true });
    },
    log: (line) => reported.push(line),
  });

  assert.equal(code, 1);
  assert.deepEqual(forge.remaining(), ['a-stuck']);
  assert.deepEqual(reported, ['could not delete the run directory of a-stuck: resource busy']);
});
