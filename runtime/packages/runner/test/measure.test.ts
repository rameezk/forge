import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLockfileOrGenerated, isTestData, measure } from '../src/measure.ts';
import { git, lines, newRepository } from './git-repository.ts';

test('a pull request that changes code and a lockfile leaves the lockfile out of the reviewable lines', () => {
  const repository = newRepository({ 'src/app.ts': lines('app', 10) });
  const base = repository.head();
  repository.write({
    'src/app.ts': lines('app', 10) + lines('feature', 40),
    'package-lock.json': lines('lock', 1500),
  });
  const head = repository.commit('feature');
  assert.deepEqual(measure(repository.path, base, head, []), {
    reviewableLines: 40,
    lockfileGeneratedLines: 1500,
    testDataLines: 0,
  });
});

test('deleted lines count beside added ones', () => {
  const repository = newRepository({ 'a.ts': lines('a', 30), 'b.ts': lines('b', 5) });
  const base = repository.head();
  repository.write({ 'a.ts': lines('a', 10), 'b.ts': lines('b', 5) + lines('c', 2) });
  const head = repository.commit('trim');
  assert.deepEqual(measure(repository.path, base, head, []), {
    reviewableLines: 22,
    lockfileGeneratedLines: 0,
    testDataLines: 0,
  });
});

test('a pull request is measured against the commit its branch left, not the base branch tip', () => {
  const repository = newRepository({ 'a.ts': lines('a', 5) });
  const fork = repository.head();
  repository.write({ 'other.ts': lines('other', 100) });
  repository.commit('base moves on');
  repository.checkout(fork);
  repository.write({ 'a.ts': lines('a', 5) + lines('more', 3) });
  const head = repository.commit('branch work');
  const tip = repository.revision('main');
  assert.deepEqual(measure(repository.path, tip, head, []), {
    reviewableLines: 3,
    lockfileGeneratedLines: 0,
    testDataLines: 0,
  });
});

test('a renamed file counts only the lines that changed with it', () => {
  const repository = newRepository({ 'old name.ts': lines('body', 20) });
  const base = repository.head();
  git(repository.path, 'mv', 'old name.ts', 'new.ts');
  repository.write({ 'new.ts': lines('body', 20) + lines('extra', 3) });
  const head = repository.commit('rename');
  assert.deepEqual(measure(repository.path, base, head, []), {
    reviewableLines: 3,
    lockfileGeneratedLines: 0,
    testDataLines: 0,
  });
});

test('a binary file adds no lines', () => {
  const repository = newRepository({ 'a.ts': lines('a', 1) });
  const base = repository.head();
  repository.write({ 'logo.png': Buffer.from([0, 1, 2, 3, 0, 255]) });
  const head = repository.commit('logo');
  assert.deepEqual(measure(repository.path, base, head, []), {
    reviewableLines: 0,
    lockfileGeneratedLines: 0,
    testDataLines: 0,
  });
});

test('a file with an unusual name is classified by its path', () => {
  const repository = newRepository({ 'a.ts': lines('a', 1) });
  const base = repository.head();
  repository.write({ 'dir with space/yarn.lock': lines('y', 7), 'ünï.ts': lines('u', 4) });
  const head = repository.commit('names');
  assert.deepEqual(measure(repository.path, base, head, []), {
    reviewableLines: 4,
    lockfileGeneratedLines: 7,
    testDataLines: 0,
  });
});

test('lockfiles and generated files are recognised by path', () => {
  for (const path of ['package-lock.json', 'a/b/yarn.lock', 'Cargo.lock', 'src/generated/x.ts', 'api.pb.go', 'dist/app.min.js']) {
    assert.equal(isLockfileOrGenerated(path), true, path);
  }
  for (const path of ['src/lock.ts', 'docs/generated-notes.md', 'package.json']) {
    assert.equal(isLockfileOrGenerated(path), false, path);
  }
});

test('given a repository whose testDataPaths adds a folder of recorded responses, a pull request adding 3000 lines there and 300 lines of code has 3000 lines of test data and 300 reviewable', () => {
  const repository = newRepository({ 'src/app.ts': lines('app', 10) });
  const base = repository.head();
  repository.write({
    'src/app.ts': lines('app', 10) + lines('feature', 300),
    'recordings/api/users.json': lines('user', 3000),
  });
  const head = repository.commit('feature');
  assert.deepEqual(measure(repository.path, base, head, ['recordings/']), {
    reviewableLines: 300,
    lockfileGeneratedLines: 0,
    testDataLines: 3000,
  });
});

test('given a repository with no testDataPaths, a snapshot file counts as recorded test data', () => {
  const repository = newRepository({ 'src/app.ts': lines('app', 10) });
  const base = repository.head();
  repository.write({ 'src/__snapshots__/app.test.ts.snap': lines('snap', 25), 'src/app.ts': lines('app', 14) });
  const head = repository.commit('snapshot');
  assert.deepEqual(measure(repository.path, base, head, []), {
    reviewableLines: 4,
    lockfileGeneratedLines: 0,
    testDataLines: 25,
  });
});

test('a configured pattern adds to the defaults', () => {
  const repository = newRepository({ 'src/app.ts': lines('app', 10) });
  const base = repository.head();
  repository.write({
    'recordings/a.json': lines('a', 11),
    'test/fixtures/b.json': lines('b', 13),
    'src/app.ts': lines('app', 12),
  });
  const head = repository.commit('data');
  assert.deepEqual(measure(repository.path, base, head, ['recordings/']), {
    reviewableLines: 2,
    lockfileGeneratedLines: 0,
    testDataLines: 24,
  });
});

test('every default test data pattern is recognised and a look-alike is not', () => {
  for (const path of [
    'fixtures/a.json',
    'src/test/fixtures/a.json',
    '__fixtures__/a.json',
    'pkg/testdata/a.txt',
    'cassettes/a.yaml',
    'a/b/c.snap',
    'x.snap',
  ]) {
    assert.equal(isTestData(path, []), true, path);
  }
  for (const path of ['src/fixtures.ts', 'src/my-fixtures/a.json', 'snap.ts', 'a.snapshot', 'recordings/a.json']) {
    assert.equal(isTestData(path, []), false, path);
  }
});

test('a configured glob with a folder is matched from the repository root', () => {
  assert.equal(isTestData('api/recorded/a.json', ['api/recorded/']), true);
  assert.equal(isTestData('other/api/recorded/a.json', ['api/recorded/']), false);
  assert.equal(isTestData('data/a.golden', ['**/*.golden']), true);
});

test('a lockfile inside a test data folder counts as a lockfile', () => {
  const repository = newRepository({ 'a.ts': lines('a', 1) });
  const base = repository.head();
  repository.write({ 'fixtures/app/yarn.lock': lines('y', 9), 'fixtures/app/data.json': lines('d', 4) });
  const head = repository.commit('fixtures');
  assert.deepEqual(measure(repository.path, base, head, []), {
    reviewableLines: 0,
    lockfileGeneratedLines: 9,
    testDataLines: 4,
  });
});
