import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type RunRecord } from '@forge/shared';
import { main as cleanUp, type CleanUpSeams } from '../src/clean-up-main.ts';
import { diskReadingOf } from '../src/disk.ts';
import { sampleRun } from '../../shared/test/store/support.ts';
import { startedDispatch } from './helpers.ts';

const AT = '2026-12-30T10:00:00.000Z';
const PULL = { repository: 'forge', number: 7, url: 'https://github.com/rameezk/forge/pull/7' };

const daysAgo = (days: number): string => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const box = () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'forge-clean-up-'));
  const store = Store.open(join(stateDir, 'forge.db'));
  const transcripts = join(stateDir, 'transcripts');
  mkdirSync(transcripts);
  const runDirectory = (id: string): string => join(stateDir, 'work', id);
  const record = (id: string, overrides: Partial<RunRecord> = {}): void => {
    store.runs.insertRun(sampleRun({ id, transcriptRef: `${id}.jsonl`, endTime: daysAgo(0), ...overrides }));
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
    failedDispatch: (id: string, number: number): void => {
      const dispatchId = startedDispatch(store, 'forge', number, id, AT);
      store.workloads.endDispatch(dispatchId, { state: 'failed', reason: 'check-failed', detail: null }, AT);
    },
    remaining: (): string[] => readdirSync(join(stateDir, 'work')).toSorted(),
    cleanUp: (seams?: CleanUpSeams) =>
      cleanUp({ FORGE_STATE_DIR: stateDir }, { disk: () => ({ space: 1, inodes: 1 }), ...seams }),
    diskFreeing: (start: number, perDirectory: number) => {
      const total = readdirSync(join(stateDir, 'work')).length;
      return () => {
        const space = start + perDirectory * (total - readdirSync(join(stateDir, 'work')).length);
        return { space, inodes: 1 };
      };
    },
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
  forge.failedDispatch('failed', 4);

  assert.equal(await forge.cleanUp(), 0);

  assert.deepEqual(forge.remaining(), ['failed', 'manual', 'running', 'unsettled']);
});

test('a run that ended more than 14 days ago loses its whole directory, and one that ended since keeps every file however old', async () => {
  const forge = box();
  forge.record('failed-long-ago', { endTime: daysAgo(14.01) });
  forge.record('manual-long-ago', { endTime: daysAgo(15) });
  forge.record('failed-today');
  forge.record('failed-within', { endTime: daysAgo(13.99) });
  forge.failedDispatch('failed-long-ago', 1);
  forge.failedDispatch('failed-today', 2);
  forge.failedDispatch('failed-within', 3);
  const vendored = join(forge.runDirectory('failed-today'), 'node_modules', 'installed');
  const longAgo = new Date(daysAgo(30));
  utimesSync(vendored, longAgo, longAgo);

  assert.equal(await forge.cleanUp(), 0);

  assert.deepEqual(forge.remaining(), ['failed-today', 'failed-within']);
  assert.ok(existsSync(vendored));
});

test('a directory with no run record is deleted 14 days after it was last changed', async () => {
  const forge = box();
  const unrecorded = (name: string, changed: string): void => {
    mkdirSync(join(forge.runDirectory(name), 'repository'), { recursive: true });
    utimesSync(forge.runDirectory(name), new Date(changed), new Date(changed));
  };
  unrecorded('changed-long-ago', daysAgo(14.01));
  unrecorded('changed-within', daysAgo(13.99));
  unrecorded('changed-today', daysAgo(0));

  assert.equal(await forge.cleanUp(), 0);

  assert.deepEqual(forge.remaining(), ['changed-today', 'changed-within']);
});

test('a failed run that ended more than 14 days ago keeps its directory until its diagnosis ends', async () => {
  const forge = box();
  forge.record('diagnosed', { endTime: daysAgo(15) });
  forge.failedDispatch('diagnosed', 1);
  const started = forge.store.diagnoses.startDiagnosis('diagnosed', 'diagnosis', new Date().toISOString());

  assert.equal(await forge.cleanUp(), 0);
  assert.deepEqual(forge.remaining(), ['diagnosed']);

  forge.store.diagnoses.endDiagnosis(started, 'failed', new Date().toISOString(), {});

  assert.equal(await forge.cleanUp(), 0);
  assert.deepEqual(forge.remaining(), []);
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
  const nonUtf8Folder = Buffer.concat([Buffer.from(`${module}/`), Buffer.from([0xff])]);
  mkdirSync(nonUtf8Folder);
  writeFileSync(Buffer.concat([nonUtf8Folder, Buffer.from('/source')]), 'vendored');
  chmodSync(nonUtf8Folder, 0o555);
  execFileSync(
    'bash',
    ['-c', 'name=$(printf %0255d 0); for _ in {1..20}; do mkdir $name && cd $name || exit; done; touch source; chmod 555 .'],
    { cwd: module, stdio: 'ignore' },
  );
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

test('under 15% of space free, the oldest ended run directories are deleted until 20% is free', async () => {
  const forge = box();
  forge.record('a-newest', { endTime: daysAgo(1) });
  forge.record('b-oldest', { endTime: daysAgo(10) });
  forge.record('c-older', { endTime: daysAgo(8) });
  forge.record('d-newer', { endTime: daysAgo(5) });
  for (const [index, id] of forge.remaining().entries()) forge.failedDispatch(id, index + 1);

  assert.equal(await forge.cleanUp({ disk: forge.diskFreeing(0.14, 0.03) }), 0);

  assert.deepEqual(forge.remaining(), ['a-newest', 'd-newer']);
});

test('under 15% of inodes free, an ended failed run directory is deleted however much space is free', async () => {
  const forge = box();
  forge.record('failed');
  forge.failedDispatch('failed', 1);

  assert.equal(await forge.cleanUp({ disk: () => ({ space: 0.9, inodes: 0.14 }) }), 0);

  assert.deepEqual(forge.remaining(), []);
});

test('however low the disk, a running workload, one with no outcome recorded yet, one being diagnosed and a directory with no run record are kept', async () => {
  const forge = box();
  forge.record('running', { status: 'running', endTime: null });
  forge.record('unsettled');
  forge.record('diagnosed');
  forge.record('failed');
  mkdirSync(forge.runDirectory('unrecorded'));
  startedDispatch(forge.store, 'forge', 1, 'unsettled', new Date().toISOString());
  forge.record('diagnosis');
  forge.failedDispatch('diagnosed', 2);
  forge.failedDispatch('failed', 3);
  forge.store.diagnoses.startDiagnosis('diagnosed', 'diagnosis', new Date().toISOString());

  assert.equal(await forge.cleanUp({ disk: () => ({ space: 0, inodes: 0 }) }), 0);

  assert.deepEqual(forge.remaining(), ['diagnosed', 'diagnosis', 'running', 'unrecorded', 'unsettled']);
});

test('the box disk reads as a share of space and of inodes free, and a filesystem that counts neither reads as all free', () => {
  const { space, inodes } = diskReadingOf(tmpdir())();

  assert.ok(space >= 0 && space <= 1, `space free was ${space}`);
  assert.ok(inodes >= 0 && inodes <= 1, `inodes free was ${inodes}`);
  assert.deepEqual(diskReadingOf('/proc')(), { space: 1, inodes: 1 });
});
