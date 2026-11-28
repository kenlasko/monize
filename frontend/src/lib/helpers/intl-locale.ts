/**
 * A locale `Intl` accepts for the reader's UI language: the pseudo-locale and a
 * malformed tag fall back to English, so a month or weekday name is always a
 * real word.
 */
export function intlLocale(locale: string | undefined): string {
  if (!locale || locale === 'xx') return 'en';
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? 'en';
  } catch {
    return 'en';
  }
}
