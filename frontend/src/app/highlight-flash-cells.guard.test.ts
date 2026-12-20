import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// A deep-linked row flashes by animating the ROW's background and inset ring
// (`animate-highlight-flash`, globals.css). A UI style that paints the row's
// cells an opaque colour covers that animation, so the flash never shows:
// Folio's alternate register bands did exactly that (#3169). A rule that gives
// a flashable row's cells a background must leave a flashing row out, inherit
// the row's colour, or apply only while hovered.
const FLASHABLE_ROWS = /\.ui-(register|list|sched)-row\b/;
const CELL = />\s*(td|th|\*)\b/;
const HARMLESS_VALUE = /^(inherit|transparent)$/;

function cellBackgroundsOverFlash(css: string): string[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(
    ([, selectorList, body]) => {
      const value = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/
        .exec(body)?.[1]
        ?.trim();
      if (!value || HARMLESS_VALUE.test(value.replace(/\s*!important$/, '')))
        return [];
      return selectorList
        .split(',')
        .map((s) => s.trim())
        .filter(
          (s) =>
            FLASHABLE_ROWS.test(s) &&
            CELL.test(s) &&
            !s.includes(':not(.animate-highlight-flash)') &&
            !s.includes(':hover'),
        );
    },
  );
}

describe("a UI style never paints a flashable row's cells over the deep-link flash", () => {
  const dir = resolve(__dirname);
  const sheets = readdirSync(dir).filter(
    (f) => f.startsWith('ui-styles') && f.endsWith('.css'),
  );

  it('finds the UI style sheets', () => {
    expect(sheets.length).toBeGreaterThan(0);
  });

  it.each(sheets)("%s leaves a flashing row's cells unpainted", (sheet) => {
    expect(
      cellBackgroundsOverFlash(readFileSync(resolve(dir, sheet), 'utf8')),
    ).toEqual([]);
  });

  it('catches a band painted on every cell of a register row', () => {
    const css = `html[data-ui-style='folio'] .ui-register-row[data-band='1'] > td { background-color: var(--ui-register-band); }`;
    expect(cellBackgroundsOverFlash(css)).toEqual([
      "html[data-ui-style='folio'] .ui-register-row[data-band='1'] > td",
    ]);
  });

  it('accepts the band once a flashing row is left out, an inherited colour and a hover tint', () => {
    const css = `
      html[data-ui-style='folio'] .ui-register-row[data-band='1']:not(.animate-highlight-flash) > td { background-color: red; }
      html[data-ui-style='folio'] .ui-register-row > td.sticky { background-color: inherit; }
      html[data-ui-style='folio'] .ui-list-row:hover > td.sticky { background-color: var(--color-gray-100); }`;
    expect(cellBackgroundsOverFlash(css)).toEqual([]);
  });
});
