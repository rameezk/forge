export const textOf = (fragment: string): string =>
  fragment.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

export const openingTag = (element: string): string => element.slice(0, element.indexOf('>') + 1);

export const tileValue = (body: string, name: string): string =>
  body.match(new RegExp(`<div[^>]*\\sdata-tile="${name}"[^>]*>\\s*<span[^>]*>[^<]*</span>\\s*<div[^>]*\\sdata-tile-value[^>]*>([\\s\\S]*?)</div>`))?.[1] ?? 'missing';

export const tile = (body: string, name: string): string =>
  body.match(new RegExp(`<div[^>]*\\sdata-tile="${name}"[^>]*>[\\s\\S]*?</div>\\s*(?:<span[^>]*>[\\s\\S]*?</span>\\s*)?</div>`))?.[0] ?? 'missing';

export const slice = (markup: string, pattern: RegExp): string => markup.match(pattern)?.[0] ?? '';

const chartPattern = (layout: 'wide' | 'narrow'): RegExp => new RegExp(`<svg[^>]*\\sdata-chart-layout="${layout}"[\\s\\S]*?</svg>`, 'g');

export const chartsIn = (page: string, layout: 'wide' | 'narrow'): string[] => page.match(chartPattern(layout)) ?? [];

const REFERENCE_VIEWBOX = /viewBox="0 0 (?:720|348) /;

export const oneWidthPerChart = (page: string): string =>
  page.replace(chartPattern('narrow'), '').replace(chartPattern('wide'), (chart) => (REFERENCE_VIEWBOX.test(chart) ? chart : ''));

export const rowFor = (body: string, id: string): string =>
  body.match(new RegExp(`<tr[^>]*\\sdata-run="${id}"[\\s\\S]*?</tr>`))?.[0] ?? 'missing';

export const cardFor = (body: string, id: string): string =>
  body.match(new RegExp(`<article[^>]*\\sdata-run-card="${id}"[\\s\\S]*?</article>`))?.[0] ?? 'missing';

export const linksIn = (markup: string): [string, string][] =>
  [...markup.matchAll(/<a\s[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((match) => [textOf(match[2]!), match[1]!]);

export const detailsBlocks = (body: string, opening: RegExp): string[] => {
  const blocks: string[] = [];
  for (const match of body.matchAll(opening)) {
    let depth = 0;
    for (const tag of body.slice(match.index).matchAll(/<details\b|<\/details>/g)) {
      depth += tag[0] === '</details>' ? -1 : 1;
      if (depth === 0) {
        blocks.push(body.slice(match.index, match.index + tag.index + tag[0].length));
        break;
      }
    }
  }
  return blocks;
};

export const cohortUnderNext = (href: string): string => href.replace(/^\/cohorts\//, '/next/cohorts/');
