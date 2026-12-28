import { roundFxRate } from "../../../common/fx-entry.util";
import { MnyTransaction } from "../model/mny-rows";
import { MnyFileCurrencies } from "./map-reference";

/** The rate one trade itself records, both ways round. */
export interface RecordedTradeRate {
  /** Security currency for one unit of the account's, exactly as Money stored it. */
  readonly securityPerAccount: number;
  /** Security -> account, as Monize stores `exchange_rate`. */
  readonly rate: number;
}

/**
 * The exchange rate Money recorded on the trade itself, or null when the trade
 * records none that applies.
 *
 * `TRN.dRateToBase` turns the row's amount, in its account's currency, into the
 * file's base currency. That is the trade's own security rate only when the
 * security is quoted in the base currency, which is how Money comes to show
 * CD-01 of `sample-moneyplus-regression.mny` (10,100.31 USD at 5) as 50,501.55
 * BRL at 5.00 a unit (issue #3352). A security in a third currency, or a
 * foreign security held in a base-currency account, has no rate on its row.
 *
 * The rate belongs to the currencies the file records, so it is not used for an
 * account the wizard gave another currency, nor when the file names no base.
 * Money writes null or 0 on a row it recorded no rate for. A rate of exactly 1
 * between two currencies is not taken either: stored, it would read as a trade
 * nothing converted (`tradePriceInSecurityCurrencySql`).
 */
export function recordedTradeRate(
  row: MnyTransaction,
  securityCurrency: string,
  accountCurrency: string,
  currencies: MnyFileCurrencies,
): RecordedTradeRate | null {
  if (
    row.account === null ||
    securityCurrency !== currencies.base ||
    accountCurrency !== currencies.byAccountHandle.get(row.account) ||
    !(row.rateToBase > 0) ||
    row.rateToBase === 1
  ) {
    return null;
  }
  const rate = roundFxRate(1 / row.rateToBase);
  return rate > 0 ? { securityPerAccount: row.rateToBase, rate } : null;
}
