import { EntityManager } from "typeorm";
import { UserPreference } from "../users/entities/user-preference.entity";
import { preferredCurrency } from "../common/default-currency.util";
import { FIAT_MONEY_DECIMALS } from "../common/round.util";
import { convertRateParts } from "./rate-basis-parts";

/**
 * One currency's largest row, as a detail page reads it: the columns the
 * reports' rate rule needs beside the row's own amount, currency and day.
 */
export interface LargestCandidate {
  amount: string | number;
  currencyCode: string;
  /** `yyyy-MM-dd`. */
  transactionDate: string;
  fx_original_currency?: string | null;
  fx_exchange_rate?: string | number | null;
}

/** The currencies that had no admissible rate, so the largest is unknown. */
export interface LargestMissingRates {
  currencies: string[];
  reportingCurrency: string;
}

/**
 * The candidate with the largest absolute amount in the reader's reporting
 * currency, ties to the later day and then to the earlier candidate. Amounts in
 * two currencies do not compare, so each candidate converts at the rate it
 * settled at or the market rate on its own day (INV-FX-002, INV-FX-001), as the
 * detail pages' per-account breakdown does. When any candidate has no
 * admissible rate the largest is unknown: `largest` is `null` and
 * `missingRates` names the currencies. One currency needs no rate and ranks
 * natively.
 */
export async function rankLargestInReportingCurrency<
  T extends LargestCandidate,
>(
  m: EntityManager,
  userId: string,
  candidates: readonly T[],
): Promise<{ largest: T | null; missingRates: LargestMissingRates | null }> {
  const values = candidates.map((c) => Number(c.amount));
  let reporting = "";
  if (new Set(candidates.map((c) => c.currencyCode)).size > 1) {
    reporting = preferredCurrency(
      await m.getRepository(UserPreference).findOne({ where: { userId } }),
    );
    const converted = await convertRateParts(
      (sql, params) => m.query(sql, params),
      candidates.map((c, i) => ({
        key: String(i),
        currencyCode: c.currencyCode,
        amount: c.amount,
        fx_day: c.transactionDate,
        fx_original_currency: c.fx_original_currency,
        fx_exchange_rate: c.fx_exchange_rate,
      })),
      reporting,
      (row) => row.key,
      { sums: ["amount"], currency: "currencyCode" },
      FIAT_MONEY_DECIMALS,
    );
    const missing = new Set<string>();
    candidates.forEach((c, i) => {
      if (c.currencyCode === reporting) return;
      const value = converted.get(String(i))?.amount ?? null;
      if (value === null) missing.add(c.currencyCode);
      else values[i] = value;
    });
    if (missing.size > 0) {
      return {
        largest: null,
        missingRates: {
          currencies: [...missing].sort(),
          reportingCurrency: reporting,
        },
      };
    }
  }
  let best = -1;
  values.forEach((value, i) => {
    if (
      best < 0 ||
      Math.abs(value) > Math.abs(values[best]) ||
      (Math.abs(value) === Math.abs(values[best]) &&
        candidates[i].transactionDate > candidates[best].transactionDate)
    ) {
      best = i;
    }
  });
  return {
    largest: best < 0 ? null : candidates[best],
    missingRates: null,
  };
}
