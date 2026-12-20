/**
 * A listed option's OCC symbol, read into its parts.
 *
 * The OCC (Options Clearing Corporation) format is the underlying's root of
 * one to six letters (a trailing digit marks an adjusted root, as in `ABC1`),
 * optionally padded with spaces to six, then the expiry as YYMMDD, `C` or `P`,
 * and the strike as eight digits with three implied decimals: the symbol
 * `AVGO271217C00300000` is a call on AVGO expiring 2027-12-17 at 300.
 *
 * Anything else returns null, so a caller prefills only from a symbol it can
 * read in full and never from a guess.
 */
export interface ParsedOptionSymbol {
  underlying: string;
  /** `YYYY-MM-DD`. */
  expirationDate: string;
  right: 'CALL' | 'PUT';
  strike: number;
}

const OCC_PATTERN = /^([A-Z]{1,6}[0-9]?) *(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

export function parseOptionSymbol(symbol: string | null | undefined): ParsedOptionSymbol | null {
  const match = OCC_PATTERN.exec((symbol ?? '').trim().toUpperCase());
  if (!match) return null;
  const [, underlying, yy, mm, dd, cp, strikeDigits] = match;
  const year = 2000 + Number(yy);
  const month = Number(mm);
  const day = Number(dd);
  // A calendar date that exists: `new Date(Date.UTC(...))` rolls 31 Feb over,
  // so the parts are compared back.
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    underlying,
    expirationDate: `${year}-${mm}-${dd}`,
    right: cp === 'C' ? 'CALL' : 'PUT',
    strike: Number(strikeDigits) / 1000,
  };
}
