import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const colors = new Map(
  [...readFileSync(new URL('../src/next.css', import.meta.url), 'utf8').matchAll(/--color-([a-z-]+): (#[0-9A-Fa-f]{6});/g)].map((match) => [match[1]!, match[2]!]),
);

const luminance = (hex: string): number => {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
};

const contrast = (one: string, other: string): number => {
  const [lighter, darker] = [luminance(colors.get(one)!), luminance(colors.get(other)!)].sort((a, b) => b - a);
  return (lighter! + 0.05) / (darker! + 0.05);
};

const SURFACES = ['bg', 'surface', 'raised'];

const TEXT: Record<string, string[]> = {
  fg: [...SURFACES, 'problem-soft'],
  muted: SURFACES,
  person: SURFACES,
  forge: SURFACES,
  landed: SURFACES,
  problem: [...SURFACES, 'problem-soft'],
  held: SURFACES,
};

test("given the new UI's colours, when each text colour is set on each surface it is used on, then the contrast is at least 4.5:1", () => {
  for (const [text, surfaces] of Object.entries(TEXT)) {
    for (const surface of surfaces) {
      assert.ok(contrast(text, surface) >= 4.5, `${text} on ${surface} is ${contrast(text, surface).toFixed(2)}:1`);
    }
  }
});

test('given a colour is added to the new UI, when the contrast is checked, then it is either a surface, a line or a text colour', () => {
  assert.deepEqual([...colors.keys()].sort(), [...SURFACES, ...Object.keys(TEXT), 'problem-soft', 'line', 'line-strong'].sort());
});

const GRAPHICS: Record<string, string[]> = {
  fg: ['bg', 'surface'],
  problem: ['problem-soft'],
  landed: ['surface'],
  held: ['surface'],
};

test("given the new UI's colours, when each graphic colour is drawn on a surface it is used on, then the contrast is at least 3:1", () => {
  for (const [graphic, surfaces] of Object.entries(GRAPHICS)) {
    for (const surface of surfaces) {
      assert.ok(contrast(graphic, surface) >= 3, `${graphic} on ${surface} is ${contrast(graphic, surface).toFixed(2)}:1`);
    }
  }
});
