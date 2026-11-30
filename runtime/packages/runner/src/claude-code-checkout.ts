import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SkillCatalog } from '@forge/shared';
import { SkillNotFound } from './checkout.ts';

const SKILL_COMMAND = /^\/([^ ]+)/;

const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const lineCountOf = (path: string): number | null => {
  try {
    return readFileSync(path, 'utf8').split('\n').length;
  } catch {
    return null;
  }
};

export const claudeCodeCatalog = (root: string): SkillCatalog => {
  const skillsDir = join(root, '.claude', 'skills');
  const skills = new Map<string, string[]>();
  const skillLines = new Map<string, number>();
  const names = isDirectory(skillsDir) ? readdirSync(skillsDir).sort() : [];
  for (const name of names) {
    const file = join(skillsDir, name, 'SKILL.md');
    const lines = isFile(file) ? lineCountOf(file) : null;
    if (lines === null) {
      continue;
    }
    skills.set(name, [file]);
    skillLines.set(file, lines);
  }
  return { root, skills, skillLines };
};

export const requireClaudeCodeSkill = (catalog: SkillCatalog, prompt: string): void => {
  const name = SKILL_COMMAND.exec(prompt)?.[1];
  if (name === undefined) {
    return;
  }
  const answered =
    SKILL_NAME.test(name) &&
    (catalog.skills.has(name) ||
      isFile(join(catalog.root, '.claude', 'commands', `${name}.md`)));
  if (!answered) {
    throw new SkillNotFound(`skill '${name}' not found in the checkout`);
  }
};
