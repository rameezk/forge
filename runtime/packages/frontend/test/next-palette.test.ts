import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const stylesheet = readFileSync(new URL('../src/next.css', import.meta.url), 'utf8');

const SURFACES = ['bg', 'surface', 'raised', 'problem-soft', 'held-soft'];
const DIVIDERS = ['line', 'line-strong'];
const USES = [
  { use: 'text', minimum: 4.5, colours: ['fg', 'muted', 'person', 'forge', 'landed', 'problem', 'held'] },
  { use: 'graphic', minimum: 3, colours: ['fg', 'person', 'forge', 'landed', 'landed-dim', 'problem', 'held', 'series-3'] },
];

const coloursIn = (css: string): Map<string, string> =>
  new Map([...css.matchAll(/--color-([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]));

const luminance = (colours: Map<string, string>, name: string): number => {
  const value = colours.get(name) ?? '';
  assert.match(value, /^#[0-9a-f]{6}$/i, `${name} is not a six digit hex colour in the stylesheet`);
  const [red, green, blue] = [1, 3, 5]
    .map((start) => parseInt(value.slice(start, start + 2), 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
};

const contrast = (colours: Map<string, string>, one: string, other: string): number => {
  const [darker, lighter] = [luminance(colours, one), luminance(colours, other)].sort((a, b) => a - b);
  return (lighter! + 0.05) / (darker! + 0.05);
};

const weakPairings = (css: string): string[] => {
  const colours = coloursIn(css);
  return USES.flatMap(({ use, minimum, colours: names }) =>
    names.flatMap((name) =>
      SURFACES.flatMap((surface) => {
        const ratio = contrast(colours, name, surface);
        return ratio >= minimum ? [] : [`${use} colour ${name} on ${surface} measures ${ratio.toFixed(2)}:1, below ${minimum}:1`];
      }),
    ),
  );
};

const withColour = (name: string, value: string): string =>
  stylesheet.replace(new RegExp(`(--color-${name}:\\s*)[^;]+`), `$1${value}`);

test('given the new stylesheet, when its colours are read, then each one is measured as text or a graphic, or is a surface or a divider', () => {
  const classified = new Set([...SURFACES, ...DIVIDERS, ...USES.flatMap(({ colours }) => colours)]);

  assert.deepEqual([...coloursIn(stylesheet).keys()].sort(), [...classified].sort());
});

test('given the new stylesheet, when its colours are measured, then text reaches 4.5:1 and graphics 3:1 on every surface', () => {
  assert.deepEqual(weakPairings(stylesheet), []);
});

test('given a text colour too weak for some surfaces, when measured, then the colour and those surfaces are named', () => {
  assert.deepEqual(weakPairings(withColour('muted', '#808794')), [
    'text colour muted on raised measures 4.30:1, below 4.5:1',
    'text colour muted on problem-soft measures 4.36:1, below 4.5:1',
    'text colour muted on held-soft measures 3.97:1, below 4.5:1',
  ]);
});

test('given a colour too weak for a graphic, when measured, then it fails as a graphic too', () => {
  const weak = weakPairings(withColour('held', '#5E5E5E'));

  assert.ok(weak.includes('text colour held on bg measures 2.91:1, below 4.5:1'), weak.join('\n'));
  assert.ok(weak.includes('graphic colour held on bg measures 2.91:1, below 3:1'), weak.join('\n'));
});
