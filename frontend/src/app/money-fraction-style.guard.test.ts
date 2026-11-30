import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The Folio and Pebble styles set a headline figure's symbol and cents small,
// never dimmed: dimming them on some surfaces and not others read as a defect
// (#2637).
describe('the symbol and cents of a money figure are never dimmed', () => {
  const dir = resolve(__dirname);
  const sheets = readdirSync(dir).filter((f) => f.startsWith('ui-styles') && f.endsWith('.css'));

  it('finds the UI style sheets', () => {
    expect(sheets.length).toBeGreaterThan(0);
  });

  it.each(sheets)('%s gives no rule reaching a money piece an opacity', (sheet) => {
    const css = readFileSync(resolve(dir, sheet), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const offenders = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector, body]) => /\.ui-money-(fraction|prefix|suffix)/.test(selector) && /opacity\s*:/.test(body))
      .map(([, selector]) => selector.trim());
    expect(offenders).toEqual([]);
  });

  it('no component marks an amount as quiet', () => {
    const css = sheets.map((f) => readFileSync(resolve(dir, f), 'utf8')).join('\n');
    expect(css).not.toContain('ui-money-quiet');
  });
});
