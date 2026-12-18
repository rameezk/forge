import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLockfileOrGenerated, measure } from '../src/measure.ts';
import { git, lines, newRepository } from './git-repository.ts';

test('a pull request that changes code and a lockfile leaves the lockfile out of the reviewable lines', () => {
  const repository = newRepository({ 'src/app.ts': lines('app', 10) });
  const base = repository.head();
  repository.write({
    'src/app.ts': lines('app', 10) + lines('feature', 40),
    'package-lock.json': lines('lock', 1500),
  });
  const head = repository.commit('feature');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 40,
    lockfileGeneratedLines: 1500,
  });
});

test('deleted lines count beside added ones', () => {
  const repository = newRepository({ 'a.ts': lines('a', 30), 'b.ts': lines('b', 5) });
  const base = repository.head();
  repository.write({ 'a.ts': lines('a', 10), 'b.ts': lines('b', 5) + lines('c', 2) });
  const head = repository.commit('trim');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 22,
    lockfileGeneratedLines: 0,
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
  assert.deepEqual(measure(repository.path, tip, head), {
    reviewableLines: 3,
    lockfileGeneratedLines: 0,
  });
});

test('a renamed file counts only the lines that changed with it', () => {
  const repository = newRepository({ 'old name.ts': lines('body', 20) });
  const base = repository.head();
  git(repository.path, 'mv', 'old name.ts', 'new.ts');
  repository.write({ 'new.ts': lines('body', 20) + lines('extra', 3) });
  const head = repository.commit('rename');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 3,
    lockfileGeneratedLines: 0,
  });
});

test('a binary file adds no lines', () => {
  const repository = newRepository({ 'a.ts': lines('a', 1) });
  const base = repository.head();
  repository.write({ 'logo.png': Buffer.from([0, 1, 2, 3, 0, 255]) });
  const head = repository.commit('logo');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 0,
    lockfileGeneratedLines: 0,
  });
});

test('a file with an unusual name is classified by its path', () => {
  const repository = newRepository({ 'a.ts': lines('a', 1) });
  const base = repository.head();
  repository.write({ 'dir with space/yarn.lock': lines('y', 7), 'ünï.ts': lines('u', 4) });
  const head = repository.commit('names');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 4,
    lockfileGeneratedLines: 7,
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
