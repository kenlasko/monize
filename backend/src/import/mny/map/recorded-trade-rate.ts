import { roundFxRate } from "../../../common/fx-entry.util";
import {
  DatedRate,
  FxObservationLookup,
} from "../../../common/time-series/fx-rate-resolver";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import {
  isRecurrenceTemplate,
  isUnpostedRow,
  mapTransactionStatus,
} from "../model/mny-model";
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
 * 5.00 a unit (issue #3352).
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

/**
 * The file's rates as one account's trades read them: the rates Money recorded
 * on that account's trades, as dated observations, beside the file's own table.
 *
 * Money leaves some trades without a rate beside others of the same position
 * that have one (a CD's interest, the option side of an exercise). Reading the
 * others' keeps a position at one rate rather than part of it at the market's.
 * They stay inside their account: a trade elsewhere has nothing to be
 * consistent with, and the market's rate for its own date describes it better.
 * A voided trade's rate counts for nothing. Of several on one day the last
 * entered comes first, which is the one the resolver takes on a tie.
 */
export function accountFxLookups(
  transactions: readonly MnyTransaction[],
  currencies: MnyFileCurrencies,
  table: FxObservationLookup,
): (account: number | null) => FxObservationLookup {
  const byAccount = new Map<number, { pair: RecordedRate; own: DatedRate[] }>();
  for (const row of [...transactions].reverse()) {
    if (
      row.security === null ||
      row.account === null ||
      row.date === null ||
      isRecurrenceTemplate(row.frequency) ||
      isUnpostedRow(row.flags) ||
      mapTransactionStatus(row.clearedStatus, row.flags) ===
        TransactionStatus.VOID
    ) {
      continue;
    }
    const pair = recordedRate(row, currencies);
    if (pair === null) {
      continue;
    }
    const known = byAccount.get(row.account) ?? { pair, own: [] };
    known.own.push({ date: row.date, rate: pair.rate });
    byAccount.set(row.account, known);
  }

  const lookups = new Map<number, FxObservationLookup>();
  for (const [account, { pair, own }] of byAccount) {
    // One array per account, so the resolver prepares it once.
    const observations = [...own, ...(table(pair.from, pair.to) ?? [])];
    lookups.set(account, (from, to) =>
      from === pair.from && to === pair.to ? observations : table(from, to),
    );
  }
  return (account) =>
    (account === null ? undefined : lookups.get(account)) ?? table;
}
