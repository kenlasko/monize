import { describe, it, expect } from 'vitest';
import { COLOR_THEMES } from '@/lib/color-themes';
import { themeTokens, type Decls } from './theme-css';

/**
 * Guard test for status text that changes shade on hover.
 *
 * Light mode darkens the 600 and 700 text steps (`--text-color-*` in
 * `src/app/globals.css`), so two steps that differ in the class string can
 * land on one shade: `text-red-600 hover:text-red-700` is red-700 both ways on
 * every tinted palette, and the control stops answering the pointer. The pair
 * has to differ on every palette.
 *
 * Only a pair of different steps written in one class string is seen. Text that inherits its
 * resting colour from a parent is not.
 */
const sources = import.meta.glob('/src/**/*.tsx', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>;

const HUES = 'green|emerald|amber|yellow|orange|red';
const CLASS_STRING = /"[^"\n]*"|'[^'\n]*'|`[^`]*`/g;
const RESTING = new RegExp(`(?<![\\w:-])text-(${HUES})-(\\d+)(?![\\w/-])`, 'g');
const HOVER = new RegExp(`(?<![\\w:-])hover:text-(${HUES})-(\\d+)(?![\\w/-])`, 'g');

/** The ramp step a text utility ends up on: the text token first, as Tailwind reads it. */
function rampStep(tokens: Decls, hue: string, step: string): string {
  let name = `--text-color-${hue}-${step}` in tokens ? `--text-color-${hue}-${step}` : `--color-${hue}-${step}`;
  for (let i = 0; i < 10; i += 1) {
    const ref = tokens[name]?.match(/^var\((--[\w-]+)\)$/);
    if (!ref) break;
    name = ref[1];
  }
  return name;
}

const palettes = COLOR_THEMES.map((theme) => ({ theme, tokens: themeTokens(theme, 'light') }));

/** Resting and hover pairs in `source` that draw the same shade on some palette. */
function collapsedPairs(source: string): string[] {
  return (source.match(CLASS_STRING) ?? []).flatMap((classes) =>
    [...classes.matchAll(RESTING)].flatMap(([resting, hue, from]) =>
      [...classes.matchAll(HOVER)]
        .filter(([, hoverHue, to]) => hoverHue === hue && to !== from)
        .flatMap(([hover, , to]) => {
          const same = palettes.filter(
            ({ tokens }) => rampStep(tokens, hue, from) === rampStep(tokens, hue, to),
          );
          return same.length > 0 ? [`${resting} ${hover} (${same.length} palettes)`] : [];
        }),
    ),
  );
}

describe('status text still changes shade on hover in light mode', () => {
  it('finds no pair that lands on one shade', () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !/\.test\.tsx$/.test(path))
      .flatMap(([path, source]) => collapsedPairs(source).map((pair) => `${path}: ${pair}`));
    // Hover to a step the theme does not move onto the resting one: 800 for
    // red-600, 900 for the 600 and 700 steps of the other hues.
    expect(offenders).toEqual([]);
  });

  it('sees a pair that collapses, and passes one that does not', () => {
    expect(collapsedPairs('"text-emerald-600 hover:text-emerald-700"')).toHaveLength(1);
    expect(collapsedPairs('"text-red-600 dark:text-red-400 hover:text-red-700"')).toHaveLength(1);
    expect(collapsedPairs('"text-amber-600 hover:text-amber-800"')).toHaveLength(1);
    expect(collapsedPairs('"text-red-600 hover:text-red-800"')).toEqual([]);
    expect(collapsedPairs('"text-amber-600 hover:text-amber-900"')).toEqual([]);
    expect(collapsedPairs('"dark:text-red-600 dark:hover:text-red-700"')).toEqual([]);
  });
});
