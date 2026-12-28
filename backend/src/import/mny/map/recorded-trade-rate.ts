import { roundFxRate } from "../../../common/fx-entry.util";
import { MnyTransaction } from "../model/mny-rows";
import { MnyFileCurrencies } from "./map-reference";

/** A rate Money recorded on a `TRN` row: one unit of `from` in `to`. */
export interface RecordedRate {
  /** The file's base currency. */
  readonly from: string;
  /** The currency the file records the row's account in. */
  readonly to: string;
  readonly rate: number;
}

/**
 * The exchange rate Money recorded on the row itself, or null when it recorded
 * none.
 *
 * `TRN.dRateToBase` turns the row's amount, in its account's currency, into the
 * file's base currency; this is its inverse, base -> account. For a trade of a
 * security quoted in the base currency that is the trade's own security ->
 * account rate, which is how Money comes to show CD-01 of
 * `sample-moneyplus-regression.mny` (10,100.31 USD at 5) as 50,501.55 BRL at
 * 5.00 a unit (issue #3352). It is also what the file says the pair was worth
 * that day, for a trade near it that records none.
 *
 * The pair is the file's own, whatever currency the wizard gave the account.
 * Money writes null or 0 on a row it recorded no rate for. A rate of exactly 1
 * between two currencies is not taken either: stored, it would read as a trade
 * nothing converted (`tradePriceInSecurityCurrencySql`).
 */
export function recordedRate(
  row: MnyTransaction,
  currencies: MnyFileCurrencies,
): RecordedRate | null {
  const from = currencies.base;
  const to =
    row.account === null
      ? undefined
      : currencies.byAccountHandle.get(row.account);
  if (
    from === null ||
    to === undefined ||
    from === to ||
    !(row.rateToBase > 0) ||
    row.rateToBase === 1
  ) {
    return null;
  }
  const rate = roundFxRate(1 / row.rateToBase);
  return rate > 0 ? { from, to, rate } : null;
}
