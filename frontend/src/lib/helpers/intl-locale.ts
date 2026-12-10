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

/**
 * The locale a date is arranged and spelled in. monizeAUD's own English is
 * Australian, so a bare `en`, the browser sentinel, the pseudo-locale and no
 * locale at all resolve to `en-AU` (31/12/2024), never the runtime default,
 * which is US (12/31/2024) on a US-configured device. An explicit regional
 * tag, such as `en-US` chosen in Preferences, is passed through untouched (a
 * malformed one still throws in `Intl`, so callers keep their own fallbacks).
 */
export const DEFAULT_DATE_LOCALE = 'en-AU';

export function dateLocale(locale: string | undefined): string {
  if (!locale || locale === 'en' || locale === 'browser' || locale === 'xx') {
    return DEFAULT_DATE_LOCALE;
  }
  return locale;
}
