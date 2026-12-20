import { describe, expect, it } from 'vitest';
import { COLOR_THEMES } from './color-themes';
import {
  UI_STYLES,
  UI_STYLE_COMPANION_PALETTE,
  UI_STYLE_PALETTES,
  paletteAfterStyleChange,
  registerGroupsByDate,
  registerSplitsAmount,
} from './ui-styles';

describe('UI style palettes', () => {
  it.each(UI_STYLES)('%s offers only real palettes, each once', (style) => {
    const list = UI_STYLE_PALETTES[style];
    expect(list.every((p) => (COLOR_THEMES as readonly string[]).includes(p))).toBe(true);
    expect(new Set(list).size).toBe(list.length);
  });

  it.each(UI_STYLES)('%s keeps the accessibility palettes', (style) => {
    expect(UI_STYLE_PALETTES[style]).toEqual(
      expect.arrayContaining(['highcontrast', 'colorblind']),
    );
  });

  it.each(['folio', 'pebble', 'money'] as const)('%s lists its companion first', (style) => {
    expect(UI_STYLE_PALETTES[style][0]).toBe(UI_STYLE_COMPANION_PALETTE[style]);
  });

  it('Standard offers every palette', () => {
    expect(UI_STYLE_PALETTES.standard).toEqual(COLOR_THEMES);
  });
});

describe('paletteAfterStyleChange', () => {
  it('opens each style on its companion, whatever the route (#2928)', () => {
    expect(paletteAfterStyleChange('pebble', 'default')).toBe('studio');
    expect(paletteAfterStyleChange('pebble', 'nord')).toBe('studio');
    expect(paletteAfterStyleChange('folio', 'studio')).toBe('ledger');
    expect(paletteAfterStyleChange('standard', 'studio')).toBe('default');
    expect(paletteAfterStyleChange('standard', 'ledger')).toBe('default');
    expect(paletteAfterStyleChange('money', 'default')).toBe('moneyblue');
    expect(paletteAfterStyleChange('money', 'studio')).toBe('moneyblue');
    expect(paletteAfterStyleChange('standard', 'moneyblue')).toBe('default');
  });

  it('keeps an accessibility palette under every style', () => {
    for (const style of UI_STYLES) {
      expect(paletteAfterStyleChange(style, 'highcontrast')).toBe('highcontrast');
      expect(paletteAfterStyleChange(style, 'colorblind')).toBe('colorblind');
    }
  });
});

describe('register layout per style', () => {
  it('splits the amount into Payment and Deposit in Folio and Money only', () => {
    expect(UI_STYLES.filter(registerSplitsAmount)).toEqual(['folio', 'money']);
  });

  it('prints the date as a group row in Folio only: Money keeps its Date column', () => {
    expect(UI_STYLES.filter(registerGroupsByDate)).toEqual(['folio']);
  });
});
