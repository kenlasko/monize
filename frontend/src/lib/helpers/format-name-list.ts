/**
 * Join names the way the locale lists things ("A, B and C", or with `type`
 * `disjunction` "A, B or C"), falling back to the runtime's default locale
 * when the tag is one `Intl.ListFormat` rejects.
 */
export function formatNameList(
  locale: string,
  names: string[],
  type: 'conjunction' | 'disjunction' = 'conjunction',
): string {
  try {
    return new Intl.ListFormat(locale, { style: 'long', type }).format(names);
  } catch {
    return new Intl.ListFormat(undefined, { style: 'long', type }).format(names);
  }
}
