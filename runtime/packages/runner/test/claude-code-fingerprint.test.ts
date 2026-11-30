import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { claudeCodeInstructionsHash, claudeCodeNormalizer, claudeCodeSettingsHash, claudeCodeSkillsHash, claudeCodeAgentsHash, claudeCodeCommandsHash } from '../src/claude-code-fingerprint.ts';

const GIT_STATUS = (branch: string, status: string, commits: string): string =>
  `Intro.\n# gitStatus\nThis is the git status at the start of the conversation. Note that this status is a snapshot in time, and will not update during the conversation.\n\nCurrent branch: ${branch}\n\nMain branch (you will usually use this for PRs): main\n\nGit user: n\n\nStatus:\n${status}\n\nRecent commits:\n${commits}\n\nTrailing text that is part of the prompt.`;

test('given a system prompt carrying the date and a git status snapshot, when it is normalized, then the date and the snapshot become placeholders and the surrounding text is untouched', () => {
  const normalize = claudeCodeNormalizer({ workDir: '/nonexistent/work', configDir: '/nonexistent/config' });

  const first = normalize(
    `Today's date is 2026-10-13.\n${GIT_STATUS('main', '?? a.md\n M b.ts', 'abc one\ndef two')}`,
  );
  const second = normalize(
    `Today's date is 2027-01-02.\n${GIT_STATUS('feat/x', '(clean)', '123 three')}`,
  );

  assert.equal(first, second);
  assert.match(first, /^Today's date is <date>\./);
  assert.match(first, /conversation\.\n\n<git status>\n\nTrailing text that is part of the prompt\.$/);
});

test('given a system prompt naming the work dir, the config dir, the work dir\'s memory slug and a build suffix and a previous request id, when it is normalized, then each becomes its placeholder', () => {
  const normalize = claudeCodeNormalizer({ workDir: '/runs/7/work', configDir: '/runs/7/config' });

  assert.equal(
    normalize(
      'cc_version=2.1.296.a7e; cc_entrypoint=sdk-cli; cc_prev_req=req_011CVkqzXbq in /runs/7/work with memory at /runs/7/config/projects/-runs-7-work/memory/',
    ),
    'cc_version=2.1.296.<build>; cc_entrypoint=sdk-cli; cc_prev_req=<request> in <work dir> with memory at <config dir>/projects/<work dir slug>/memory/',
  );
});

const checkout = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), 'forge-claude-settings-'));
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  return root;
};

test('given forge\'s settings, when they are hashed, then the hash is a digest that does not depend on any checkout', () => {
  assert.match(claudeCodeSettingsHash(), /^[0-9a-f]{64}$/);
  assert.equal(claudeCodeSettingsHash(), claudeCodeSettingsHash());
});

const content = {
  '.claude/skills/first/SKILL.md': 'one\n',
  '.claude/agents/helper.md': 'one\n',
  '.claude/commands/hello.md': 'one\n',
};

const hashers = {
  skills: { hash: claudeCodeSkillsHash, file: '.claude/skills/first/SKILL.md', added: '.claude/skills/second/SKILL.md' },
  agents: { hash: claudeCodeAgentsHash, file: '.claude/agents/helper.md', added: '.claude/agents/other.md' },
  commands: { hash: claudeCodeCommandsHash, file: '.claude/commands/hello.md', added: '.claude/commands/bye.md' },
};

for (const [name, { hash, file, added }] of Object.entries(hashers)) {
  test(`given checkouts with and without ${name}, when their ${name} are hashed, then none is null, a change to them changes the hash, a change to the other directories does not, and an identical checkout hashes alike`, () => {
    const before = hash(checkout(content));

    assert.match(hash(checkout({})), /^[0-9a-f]{64}$/);
    assert.notEqual(hash(checkout({})), before);
    assert.equal(hash(checkout(content)), before);
    assert.notEqual(hash(checkout({ ...content, [file]: 'two\n' })), before);
    assert.notEqual(hash(checkout({ ...content, [added]: 'x' })), before);
    for (const other of Object.keys(content).filter((path) => path !== file)) {
      assert.equal(hash(checkout({ ...content, [other]: 'two\n' })), before, other);
    }
  });
}

test('given a checkout with Claude Code settings and hook scripts, when its skills, agents and commands are hashed, then they do not change the hashes, because forge loads neither', () => {
  const noisy = checkout({
    ...content,
    '.claude/settings.json': JSON.stringify({ hooks: { PreToolUse: [] }, env: { LD_PRELOAD: 'x' } }),
    '.claude/settings.local.json': '{}',
    '.claude/hooks/check.sh': 'echo one\n',
  });
  const plain = checkout(content);

  for (const { hash } of Object.values(hashers)) assert.equal(hash(noisy), hash(plain));
});

for (const [name, { hash }] of Object.entries(hashers)) {
  test(`given a checkout whose ${name} directory is a symlink, when its ${name} are hashed, then the target is not read, a loop terminates, and retargeting a link changes the hash`, () => {
    const outside = checkout({ [`${name}/first/SKILL.md`]: 'one\n' });
    const linked = checkout({});
    mkdirSync(join(linked, '.claude'));
    symlinkSync(join(outside, name), join(linked, '.claude', name));
    const before = hash(linked);

    writeFileSync(join(outside, name, 'first/SKILL.md'), 'two\n');
    assert.equal(hash(linked), before);

    rmSync(join(linked, '.claude', name));
    symlinkSync('.', join(linked, '.claude', name));
    const looped = hash(linked);
    assert.notEqual(looped, before);

    rmSync(join(linked, '.claude', name));
    symlinkSync('..', join(linked, '.claude', name));
    assert.notEqual(hash(linked), looped);
  });
}

test('given a skill that is a symlink to a file inside the checkout, when that file changes, then the hash changes, but a link to a file outside the checkout is hashed by its target path alone', () => {
  const outside = checkout({ 'secret.md': 'one\n' });
  const root = checkout({ 'shared/SKILL.md': 'one\n' });
  mkdirSync(join(root, '.claude/skills/inside'), { recursive: true });
  mkdirSync(join(root, '.claude/skills/outside'), { recursive: true });
  symlinkSync('../../../shared/SKILL.md', join(root, '.claude/skills/inside/SKILL.md'));
  symlinkSync(join(outside, 'secret.md'), join(root, '.claude/skills/outside/SKILL.md'));
  const before = claudeCodeSkillsHash(root);

  writeFileSync(join(outside, 'secret.md'), 'two\n');
  assert.equal(claudeCodeSkillsHash(root), before);

  writeFileSync(join(root, 'shared/SKILL.md'), 'two\n');
  assert.notEqual(claudeCodeSkillsHash(root), before);
});

test('given checkouts with and without AGENTS.md and CLAUDE.md, when their instructions are hashed, then none is null, both files are covered because forge imports both, and each change to either changes the hash', () => {
  const both = { 'AGENTS.md': 'one\n', 'CLAUDE.md': 'two\n' };
  const hash = claudeCodeInstructionsHash(checkout(both));

  assert.equal(claudeCodeInstructionsHash(checkout({})), null);
  assert.equal(claudeCodeInstructionsHash(checkout({ 'README.md': 'x' })), null);
  assert.equal(claudeCodeInstructionsHash(checkout(both)), hash);
  assert.notEqual(claudeCodeInstructionsHash(checkout({ ...both, 'AGENTS.md': 'three\n' })), hash);
  assert.notEqual(claudeCodeInstructionsHash(checkout({ ...both, 'CLAUDE.md': 'three\n' })), hash);
  assert.notEqual(claudeCodeInstructionsHash(checkout({ 'AGENTS.md': 'one\n' })), hash);
  assert.notEqual(claudeCodeInstructionsHash(checkout({ 'CLAUDE.md': 'two\n' })), hash);
  assert.notEqual(claudeCodeInstructionsHash(checkout({ 'AGENTS.md': 'one\n' })), null);
});

test('given a checkout whose AGENTS.md is a symlink to a file outside it, when its instructions are hashed, then the outside file is not read', () => {
  const outside = checkout({ 'secret.md': 'one\n' });
  const first = checkout({});
  symlinkSync(join(outside, 'secret.md'), join(first, 'AGENTS.md'));
  writeFileSync(join(outside, 'secret.md'), 'two\n');

  const before = claudeCodeInstructionsHash(first);
  writeFileSync(join(outside, 'secret.md'), 'three\n');

  assert.match(before ?? '', /^[0-9a-f]{64}$/);
  assert.equal(claudeCodeInstructionsHash(first), before);
});
