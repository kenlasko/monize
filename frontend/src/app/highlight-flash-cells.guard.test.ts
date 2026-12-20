import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// A deep-linked row flashes by animating the ROW's background and inset ring
// (`animate-highlight-flash`, globals.css). A UI style that paints the row's
// cells an opaque colour covers that animation, so the flash never shows:
// Folio's alternate register bands did exactly that (#3169). A rule that gives
// a flashable row's cells a background must leave a flashing row out, be
// `transparent`, or apply only while hovered. `inherit` is not safe on its own:
// it takes the row's animated colour, and in dark mode that colour is
// translucent, so each cell would paint it a second time over the row. It is
// allowed only on the sticky Actions cell (`td.sticky`), which every flashable
// list gives `HIGHLIGHT_FLASH_CELL` (`!bg-transparent`) while its row flashes.
const FLASHABLE_ROWS = /\.ui-(register|list|sched)-row\b/;
// A cell compound after the row, as a child (`> td`, `> *`) or a descendant
// (`td`), with or without a class, attribute or pseudo-class on it.
const CELL = /(?:^|[\s>])(td|th|\*)(?=$|[\s.:[#>,)])/;
const STICKY_CELL = /(?:^|[\s>])td\.sticky$/;

function cellBackgroundsOverFlash(css: string): string[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(
    ([, selectorList, body]) => {
      const value = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/
        .exec(body)?.[1]
        ?.trim();
      if (!value) return [];
      const color = value.replace(/\s*!important$/, '');
      if (color === 'transparent') return [];
      return selectorList
        .split(',')
        .map((s) => s.trim())
        .filter((s) => {
          const row = FLASHABLE_ROWS.exec(s);
          if (!row) return false;
          const afterRow = s.slice(row.index + row[0].length);
          if (!CELL.test(afterRow)) return false;
          if (color === 'inherit' && STICKY_CELL.test(afterRow)) return false;
          return (
            !s.includes(':not(.animate-highlight-flash)') &&
            !s.includes(':hover')
          );
        });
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

  it('catches a cell reached by a universal child, a qualified universal or a descendant', () => {
    const css = `
      html[data-ui-style='folio'] .ui-register-row > * { background-color: red; }
      html[data-ui-style='folio'] .ui-list-row > *:not(.x) { background-color: red; }
      html[data-ui-style='folio'] .ui-sched-row td { background: red; }
      html[data-ui-style='folio'] .ui-list-row th.sticky { background-color: red; }`;
    expect(cellBackgroundsOverFlash(css)).toEqual([
      "html[data-ui-style='folio'] .ui-register-row > *",
      "html[data-ui-style='folio'] .ui-list-row > *:not(.x)",
      "html[data-ui-style='folio'] .ui-sched-row td",
      "html[data-ui-style='folio'] .ui-list-row th.sticky",
    ]);
  });

  it('catches a cell inheriting the row colour unless it is the sticky Actions cell', () => {
    const css = `
      html[data-ui-style='folio'] .ui-register-row > td { background-color: inherit; }
      html[data-ui-style='folio'] .ui-register-row > td.sticky { background-color: inherit; }`;
    expect(cellBackgroundsOverFlash(css)).toEqual([
      "html[data-ui-style='folio'] .ui-register-row > td",
    ]);
  });

  it('ignores rules on the row itself, not its cells', () => {
    const css = `html[data-ui-style='folio'] .ui-register-row[data-band='1'] { background-color: red; }`;
    expect(cellBackgroundsOverFlash(css)).toEqual([]);
  });

  it('accepts the band once a flashing row is left out, an inherited colour and a hover tint', () => {
    const css = `
      html[data-ui-style='folio'] .ui-register-row[data-band='1']:not(.animate-highlight-flash) > td { background-color: red; }
      html[data-ui-style='folio'] .ui-register-row > td.sticky { background-color: inherit; }
      html[data-ui-style='folio'] .ui-list-row:hover > td.sticky { background-color: var(--color-gray-100); }`;
    expect(cellBackgroundsOverFlash(css)).toEqual([]);
  });
});
