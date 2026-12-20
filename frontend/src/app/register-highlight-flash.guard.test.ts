import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A deep-linked register row flashes (`HIGHLIGHT_FLASH`): the animation paints
 * the row's own background and inset ring. A UI style that paints the row's
 * cells opaque (a band, a hover, a selected or projected tint) covers that
 * flash, so the reader is sent to a row they cannot pick out. Every such rule
 * steps aside for a flashing row with `:not(.animate-highlight-flash)`; a
 * cell that only inherits the row's colour, or is transparent, is harmless.
 */
const APP_DIR = resolve(process.cwd(), 'src/app');
const FLASH_GUARD = ':not(.animate-highlight-flash)';

/** Sheets that still cover the flash; shrink-only. Folio's band predates the rule. */
const BASELINE: ReadonlyArray<string> = ['ui-styles-register.css'];

function offendingSelectors(css: string): string[] {
  const offenders: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selectorList, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const background = /background(?:-color)?\s*:\s*([^;]+)/.exec(body)?.[1].trim();
    if (!background || /^(inherit|transparent)\b/.test(background)) continue;
    for (const selector of selectorList.split(',').map((s) => s.trim())) {
      if (/\.ui-register-row\b[^>]*>\s*td\b/.test(selector) && !selector.includes(FLASH_GUARD)) {
        offenders.push(selector);
      }
    }
  }
  return offenders;
}

const sheets = readdirSync(APP_DIR)
  .filter((name) => /^ui-styles.*\.css$/.test(name))
  .map((name) => [name, offendingSelectors(readFileSync(resolve(APP_DIR, name), 'utf8'))] as const);

describe('a register row painted by a UI style still shows its deep-link flash', () => {
  it('paints no register cell over a flashing row outside the baseline', () => {
    const offenders = sheets.filter(([name, found]) => found.length > 0 && !BASELINE.includes(name));
    expect(offenders).toEqual([]);
  });

  it('keeps the baseline shrink-only', () => {
    const offending = new Set(sheets.filter(([, found]) => found.length > 0).map(([name]) => name));
    expect(BASELINE.filter((name) => !offending.has(name))).toEqual([]);
  });

  it('reads the sheets that paint register rows, so it cannot pass by finding none', () => {
    const names = sheets.map(([name]) => name);
    expect(names).toContain('ui-styles-money-tables.css');
    expect(names).toContain('ui-styles-register.css');
    expect(offendingSelectors('.x .ui-register-row:hover > td { background-color: red; }')).toHaveLength(1);
    expect(
      offendingSelectors('.x .ui-register-row:hover:not(.animate-highlight-flash) > td { background-color: red; }'),
    ).toEqual([]);
    expect(offendingSelectors('.x .ui-register-row > td.sticky { background-color: inherit; }')).toEqual([]);
  });
});
