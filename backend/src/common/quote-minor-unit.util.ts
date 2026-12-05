/**
 * Minor-unit quote currencies: a listing priced in a hundredth of a currency.
 *
 * Some exchanges quote shares in the currency's minor unit rather than the
 * currency itself: the London Stock Exchange in pence (Yahoo "GBp", elsewhere
 * "GBX"), the Johannesburg Stock Exchange in South African cents (Yahoo "ZAc"),
 * the Tel Aviv Stock Exchange in agorot (Yahoo "ILA"). None of these is a
 * currency a security can be recorded in: the provider's prices are divided by
 * 100 and the answer is reported in the major currency, so a JSE share quoted at
 * 26600 ZAc is stored as 266 ZAR. QIF files from brokers already carry prices in
 * the major unit and never pass through here.
 *
 * 1 minor unit = 0.01 major unit for every entry in the table.
 *
 * Not to be confused with `currency-minor-unit.util.ts`, which is about how
 * many decimal places a booked amount carries in its currency.
 */

interface MinorUnitQuoteCurrency {
  /** The upper-case code, matched case-insensitively. */
  readonly unit: string;
  /**
   * Case-sensitive spellings whose upper-case form is NOT `unit`. Yahoo's
   * "GBp" upper-cases to "GBP", the major currency itself, so it can only be
   * recognised by its exact spelling.
   */
  readonly exactAliases: readonly string[];
  /** The ISO 4217 currency the minor unit is a hundredth of. */
  readonly major: string;
}

const MINOR_UNIT_QUOTE_CURRENCIES: readonly MinorUnitQuoteCurrency[] = [
  // Pence sterling (London Stock Exchange)
  { unit: "GBX", exactAliases: ["GBp"], major: "GBP" },
  // South African cents (Johannesburg Stock Exchange); Yahoo reports "ZAc"
  { unit: "ZAC", exactAliases: [], major: "ZAR" },
  // Israeli agorot (Tel Aviv Stock Exchange)
  { unit: "ILA", exactAliases: [], major: "ILS" },
];

/**
 * The major currency a minor-unit quote code is a hundredth of ("GBp" and
 * "GBX" give "GBP", "ZAc" gives "ZAR", "ILA" gives "ILS"), or `null` when the
 * code is not a minor unit, including when it is already the major currency.
 */
export function minorUnitMajorCurrency(
  currency: string | null | undefined,
): string | null {
  if (!currency) return null;
  const trimmed = currency.trim();
  const upper = trimmed.toUpperCase();
  const entry = MINOR_UNIT_QUOTE_CURRENCIES.find(
    (e) => e.unit === upper || e.exactAliases.includes(trimmed),
  );
  return entry ? entry.major : null;
}

/**
 * Whether listings priced in this major currency may be quoted in its minor
 * unit ("GBP" for London pence, "ZAR" for JSE cents, "ILS" for Tel Aviv
 * agorot). An answer that omits its currency cannot tell the two apart.
 */
export function hasMinorUnitQuote(major: string | null | undefined): boolean {
  if (!major) return false;
  const upper = major.trim().toUpperCase();
  return MINOR_UNIT_QUOTE_CURRENCIES.some((e) => e.major === upper);
}

/** Whether the code names a minor quote unit whose prices must be divided by 100. */
export function isMinorUnitCurrency(
  currency: string | null | undefined,
): boolean {
  return minorUnitMajorCurrency(currency) !== null;
}

/**
 * The currency an answer reported in `currency` is in once its prices have
 * gone through `convertMinorUnitToMajor`: the major currency for a minor unit,
 * otherwise the code as the provider reported it.
 */
export function majorQuoteCurrency(currency: string): string {
  return minorUnitMajorCurrency(currency) ?? currency;
}

/**
 * Convert a price from a minor unit (pence, cents, agorot) to the major unit.
 * Rounds to 6 decimal places to match NUMERIC(20,6) storage. Sub-penny LSE
 * shares (e.g. 0.0318 GBX = 0.000318 GBP) need the full 6 places; rounding to
 * 4 collapsed adjacent days to the same value, zeroing out daily change.
 */
export function convertMinorUnitToMajor(minorValue: number): number {
  return Math.round((minorValue / 100) * 1000000) / 1000000;
}
