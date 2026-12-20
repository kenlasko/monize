import { COLOR_THEMES, type ColorTheme } from './color-themes';

/**
 * UI style identifiers: a second appearance axis beside the colour theme
 * (palette) and the light/dark mode. A style changes typography, shapes and
 * table styling, never colours. 'standard' applies no attribute and uses the
 * stock look; 'folio', 'pebble' and 'money' are applied as `data-ui-style`
 * on `<html>`, with their CSS in `src/app/ui-styles*.css`. Styles are
 * independent of, and composable with, every colour theme. The backend
 * validates the same list in `backend/src/users/dto/update-preferences.dto.ts`.
 */
export const UI_STYLES = ['standard', 'folio', 'pebble', 'money'] as const;

export type UiStyle = (typeof UI_STYLES)[number];

export function isUiStyle(value: unknown): value is UiStyle {
  return typeof value === 'string' && (UI_STYLES as readonly string[]).includes(value);
}

/**
 * The palette each style was designed in: Standard on `default`, Folio on the
 * green-bar `ledger`, Pebble on `studio`, Money on `moneyblue`. Picking a
 * style switches to it, so the palette a style opens with never depends on
 * the route taken to it.
 */
export const UI_STYLE_COMPANION_PALETTE: Readonly<Record<UiStyle, ColorTheme>> = {
  standard: 'default',
  folio: 'ledger',
  pebble: 'studio',
  money: 'moneyblue',
};

/**
 * Palettes every style offers, whatever its character: their promise is
 * accessibility (luminance contrast, a colour-blind-safe chart palette), and
 * a style must never be the reason a reader loses one.
 */
const ACCESSIBILITY_PALETTES: readonly ColorTheme[] = ['highcontrast', 'colorblind'];

/**
 * The palettes the colour theme picker offers under each style, companion
 * first. Standard offers every palette. Folio keeps the paper and print
 * palettes its ledger look was drawn for; Pebble the clean and dark-first
 * ones. A palette absent here still renders correctly under the style (a
 * style names no colour); the list is about which pairs were meant.
 */
export const UI_STYLE_PALETTES: Readonly<Record<UiStyle, readonly ColorTheme[]>> = {
  standard: COLOR_THEMES,
  folio: [
    'ledger',
    'msmoney',
    'newspaper',
    'latte',
    'burgundy',
    'forest',
    'solarized',
    'gruvbox',
    ...ACCESSIBILITY_PALETTES,
  ],
  pebble: [
    'studio',
    'default',
    'nord',
    'dracula',
    'tokyonight',
    'rosepine',
    'midnight',
    ...ACCESSIBILITY_PALETTES,
  ],
  // Money keeps the two Microsoft Money looks (the blue of the later
  // releases, the parchment and green of the earlier ones) and the cool
  // palettes its blue chrome was drawn against.
  money: ['moneyblue', 'msmoney', 'default', 'nord', 'midnight', ...ACCESSIBILITY_PALETTES],
};

export function isPaletteForStyle(style: UiStyle, palette: ColorTheme): boolean {
  return UI_STYLE_PALETTES[style].includes(palette);
}

/**
 * The palette to use after switching to `style`: always the style's
 * companion, except that an accessibility palette is kept (every style offers
 * it, and a style change must never cost a reader one).
 */
export function paletteAfterStyleChange(style: UiStyle, current: ColorTheme): ColorTheme {
  if (ACCESSIBILITY_PALETTES.includes(current)) return current;
  return UI_STYLE_COMPANION_PALETTE[style];
}

/**
 * Whether the register draws one signed amount as Payment and Deposit
 * columns. Folio (a ledger page) and Money (the Microsoft Money register) do;
 * the others keep one Amount column.
 */
export function registerSplitsAmount(style: UiStyle): boolean {
  return style === 'folio' || style === 'money';
}

/**
 * Whether the register prints the date as a group row over the day's entries
 * instead of a Date column. Folio only: the Money register keeps its Date
 * column, as Microsoft Money's did.
 */
export function registerGroupsByDate(style: UiStyle): boolean {
  return style === 'folio';
}
