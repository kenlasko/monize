/**
 * Icon values written before Monize adopted Lucide, by the Lucide icon each
 * one became (`docs/future-plans/icon-library.md` section 3).
 *
 * Stored icon values (`categories.icon`, `tags.icon`, `custom_reports.icon`,
 * `investment_reports.icon`) are plain Lucide names from then on. Migration
 * `database/migrations/20261204145327_lucide_icon_names.sql` rewrote the rows
 * a database held, and a restore of an older backup replays it
 * (`backend/src/backup/restore-legacy-normalizations.ts`). These maps are the
 * render-time half, for a legacy value that reaches the frontend anyway (an API
 * or MCP client still sending an old name, an artifact restored with an
 * unusable version marker): `resolveIconName` applies them only when the value is not
 * itself a Lucide name, so a Lucide icon that shares an old name (`bolt`,
 * `cog`, `computer`, `chart-bar`) is never re-mapped once picked.
 *
 * `legacy-icon-names.contract.test.ts` holds both maps equal to the
 * migration's SQL.
 */

/**
 * The hand-drawn icons that were renamed. The other 16 old names (`car`,
 * `tag`, `heart`, ...) are Lucide names already and draw the same thing.
 */
export const LEGACY_ICON_RENAMES: Readonly<Record<string, string>> = {
  'academic-cap': 'graduation-cap',
  airplane: 'plane',
  bolt: 'zap',
  'building-bank': 'landmark',
  cash: 'banknote',
  'chart-bar': 'chart-column',
  cog: 'settings',
  computer: 'monitor',
  'currency-dollar': 'circle-dollar-sign',
  'device-mobile': 'smartphone',
  'document-chart-bar': 'file-chart-column',
  duplicate: 'copy',
  'exclamation-triangle': 'triangle-exclamation-point',
  home: 'house',
  'receipt-percent': 'receipt',
  refresh: 'refresh-cw',
};

/** The old names that were already Lucide names and kept their value. */
export const LEGACY_ICON_NAMES_KEPT: readonly string[] = [
  'book-open',
  'calendar',
  'car',
  'chart-pie',
  'clipboard-check',
  'credit-card',
  'film',
  'gift',
  'heart',
  'scale',
  'shopping-bag',
  'shopping-cart',
  'tag',
  'trending-down',
  'trending-up',
  'users',
];

/**
 * The emoji the dev and demo seeds wrote, each without its U+FE0F variation
 * selector (`resolveIconName` strips it before the lookup, and the migration
 * matches both spellings).
 */
export const SEEDED_EMOJI_ICONS: Readonly<Record<string, string>> = {
  '\u{1F4B0}': 'wallet', // money bag
  '\u{1F4BC}': 'briefcase',
  '\u{1F4C8}': 'trending-up',
  '\u{1F4B5}': 'banknote',
  '\u{1F3E0}': 'house',
  '\u{1F697}': 'car',
  '\u{1F37D}': 'utensils', // fork and knife with plate
  '\u{1F6CD}': 'shopping-bag',
  '\u{1F3AC}': 'clapperboard',
  '\u2695': 'stethoscope', // medical symbol
  '\u{1F4DA}': 'book-open',
  '\u{1F487}': 'scissors', // haircut
  '\u{1F4C4}': 'file-text',
  '\u{1F9FE}': 'receipt',
  '\u{1F381}': 'gift',
  '\u2708': 'plane',
  '\u{1F4CC}': 'pin',
};
