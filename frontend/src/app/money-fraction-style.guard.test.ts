import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The Folio and Pebble styles set a headline figure's cents small, never
// dimmed: the digits right of the decimal point are as true as the rest, and
// dimming them on some surfaces and not others read as a defect (#2637).
describe('the cents of a money figure are never dimmed', () => {
  const dir = resolve(__dirname);
  const sheets = readdirSync(dir).filter((f) => f.startsWith('ui-styles') && f.endsWith('.css'));

  it('finds the UI style sheets', () => {
    expect(sheets.length).toBeGreaterThan(0);
  });

  it.each(sheets)('%s gives no rule reaching .ui-money-fraction an opacity', (sheet) => {
    const css = readFileSync(resolve(dir, sheet), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const offenders = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector, body]) => selector.includes('.ui-money-fraction') && /opacity\s*:/.test(body))
      .map(([, selector]) => selector.trim());
    expect(offenders).toEqual([]);
  });

  it('no component marks an amount as quiet', () => {
    const css = sheets.map((f) => readFileSync(resolve(dir, f), 'utf8')).join('\n');
    expect(css).not.toContain('ui-money-quiet');
  });
});
