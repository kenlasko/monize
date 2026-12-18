import { addDaysYMD } from "../common/date-utils";
import { FIAT_MONEY_DECIMALS, roundMoney } from "../common/round.util";

/**
 * Why an occurrence's amount could not be worked out, as a closed set so the
 * client can render actionable copy instead of parsing prose (issue #1247).
 *
 *  - `unresolvedSettlementRate` -- an investment-carrying schedule whose current
 *    settlement exchange rate is unknown, so what it will post is unknown.
 *  - `crossCurrencyTransfer` -- the schedule's amount is in the SOURCE account's
 *    currency and this projection is for the destination, whose currency differs.
 *    The arriving amount is resolved at posting time and no rate is applied here,
 *    so adding the source figure would be a foreign number on this balance.
 *  - `unknownEstimate` -- an estimated schedule (issue #2096) whose history
 *    estimate is unknown: no payment to estimate from, or, with a pair, a
 *    payment in a currency with no current rate.
 *  - `unknownLoanPrincipal` -- a loan bill whose projection states the payment
 *    but not how much of it is principal, so the credit to the loan account
 *    (`accountName`) is unknown.
 */
export type BalanceForecastGapReason =
  | "unresolvedSettlementRate"
  | "crossCurrencyTransfer"
  | "unknownEstimate"
  | "unknownLoanPrincipal";

/** One schedule the projection could not price, and why. */
export interface BalanceForecastGap {
  scheduledTransactionId: string;
  name: string;
  reason: BalanceForecastGapReason;
  /** The pair behind the gap, when there is one to name. */
  fromCurrency: string | null;
  toCurrency: string | null;
  /** The account whose credit is unknown, for `unknownLoanPrincipal`. */
  accountName?: string | null;
}

/**
 * One occurrence, as the projection consumes it.
 *
 * Expansion, override selection and pricing have all already happened -- they
 * belong to `ScheduledOccurrenceService`, the one place they happen (issue
 * #1247). What is left here is arithmetic: which side of a transfer this account
 * is on, and what the running balance does.
 */
export interface ForecastOccurrenceInput {
  scheduledTransactionId: string;
  name: string;
  /**
   * The account this occurrence's cash moves through -- for an investment
   * schedule the *settlement* account, not the brokerage. The caller resolves
   * it; this module only compares it against the account being charted.
   */
  accountId: string;
  transferAccountId: string | null;
  /**
   * A split's effective transfer lines: each credits its target account by the
   * negated line amount, on top of the whole split moving `accountId`. A
   * line stating `receivedAmount` (unsigned, in its target's currency)
   * credits that instead: the line amount is in the schedule's currency,
   * which a cross-currency target cannot be charted in (INV-SCHEDSPLITFX-003).
   */
  transferLines?: {
    transferAccountId: string;
    amount: number;
    receivedAmount?: number | null;
  }[];
  /**
   * The date the occurrence is applied on: the date it falls on (an override's
   * date when one moved it), or the first projected day for one already due
   * (`forecastLanding`).
   */
  dueDate: string;
  /**
   * The occurrence fell due before today and was neither posted nor skipped, so
   * it is applied on the first projected day instead (discussion #1784).
   */
  overdue?: boolean;
  /**
   * The occurrence's identity (its recurrence slot) and the date it actually
   * falls on, which `dueDate` replaces with the first projected day for one
   * already due. Carried into `applied` so the register can list the
   * occurrence on its own date and open it for editing (issue #3131).
   */
  originalDate?: string;
  occurrenceDate?: string;
  /**
   * What the occurrence would post as, an override's own values where it
   * states them: carried into `applied` so a listed occurrence shows its own
   * category and memo, not the template's (INV-OCCURRENCE-003).
   */
  categoryId?: string | null;
  description?: string | null;
  isSplit?: boolean;
  /**
   * What this occurrence would post today, or `null` when that cannot be
   * determined. `null` is never the persisted snapshot: an occurrence nobody can
   * price makes the running balance after it unknown, so it is reported as a gap
   * and the caller withholds the series.
   */
  amount: number | null;
  /** Set when `amount` is null, so the caller can say why. */
  gapReason?: BalanceForecastGapReason;
  gapFromCurrency?: string | null;
  gapToCurrency?: string | null;
  gapAccountName?: string | null;
}

export interface ForecastPoint {
  date: string;
  balance: number;
}

/**
 * The overdue occurrences a projection applied on its first day, so the client
 * can say why that day drops (discussion #1784).
 */
export interface BalanceForecastOverdue {
  /** The day they were applied on: the first projected day, tomorrow. */
  date: string;
  /** How many occurrences, each counted once. */
  count: number;
  /** Their signed net effect on this account. */
  amount: number;
}

/**
 * One occurrence the projection applied to this account, so a surface listing
 * the projection's rows (the Transactions register, issue #3131) lists exactly
 * what the series added up, at the same signed amount.
 */
export interface AppliedForecastOccurrence {
  scheduledTransactionId: string;
  name: string;
  /** The recurrence slot: the key an override for this occurrence is stored under. */
  originalDate: string;
  /** The date the occurrence falls on (an override's date when one moved it). */
  occurrenceDate: string;
  /** The day the series applied it: `occurrenceDate`, or tomorrow for one already due. */
  appliedOn: string;
  /** Fell due before today and was neither posted nor skipped. */
  overdue: boolean;
  /** Its signed effect on this account's balance, in the account's currency. */
  amount: number;
  /** The category it would post under: its override's own, else the schedule's. */
  categoryId: string | null;
  /** The memo it would post with: its override's own, else the schedule's. */
  description: string | null;
  /** Whether it would post as a split, by its override where one decides. */
  isSplit: boolean;
}

/**
 * Where an occurrence lands on a projection anchored at `today`, and whether it
 * is overdue (discussion #1784).
 *
 * The anchor is today's balance, a fact, so nothing is applied on it and the
 * first projected day is tomorrow. An occurrence the expansion returns on or
 * before today was neither posted nor skipped -- both advance `next_due_date`
 * past it, and the expansion walks from there -- so it is still owed: it lands
 * on that first day instead of being dropped. Only one due BEFORE today is
 * overdue; a bill due today is not late yet. The cash-flow forecast
 * (`frontend/src/lib/forecast.ts`) applies the same rule on its own first day,
 * which is today.
 */
export function forecastLanding(
  dueDate: string,
  today: string,
): { date: string; overdue: boolean } {
  if (dueDate > today) return { date: dueDate, overdue: false };
  return { date: addDaysYMD(today, 1), overdue: dueDate < today };
}

/** Whether this occurrence moves money through `accountId` at all. */
function touchesAccount(
  o: ForecastOccurrenceInput,
  accountId: string,
): boolean {
  return (
    o.accountId === accountId ||
    o.transferAccountId === accountId ||
    !!o.transferLines?.some((l) => l.transferAccountId === accountId)
  );
}

/**
 * Signed effect `amount` has on `accountId` (a transfer's destination receives
 * the source's outflow, so it lands positive). One function, so a base
 * occurrence and an overridden one cannot pick up different sign conventions.
 */
function deltaFor(
  o: ForecastOccurrenceInput,
  accountId: string,
  amount: number,
  decimals: number,
): number {
  let delta = 0;
  if (o.accountId === accountId) delta += amount;
  if (o.transferAccountId === accountId) delta += Math.abs(amount);
  for (const l of o.transferLines ?? []) {
    if (l.transferAccountId !== accountId) continue;
    // A stated received amount is unsigned: it arrives when the line takes
    // money out of the source, and leaves when the line brings money in.
    const credit =
      l.receivedAmount !== undefined && l.receivedAmount !== null
        ? l.amount < 0
          ? l.receivedAmount
          : -l.receivedAmount
        : -l.amount;
    delta = roundMoney(delta + credit, decimals);
  }
  return delta;
}

/**
 * Accumulate the occurrences' deltas into a per-date map, merged with any
 * `actualByDate` (future-dated real transactions).
 *
 * Returns the gaps alongside the map: a schedule with an unknown amount whose
 * occurrences all fall outside the window never reaches this function, so "is
 * this forecast complete" is answered from the occurrences that actually landed
 * (issue #1247). The caller withholds the series when `gaps` is non-empty.
 *
 * `overdue` counts the occurrences flagged `overdue` that touch this account
 * and nets the deltas of the ones that are priced.
 */
export function accumulateForecastDeltas(
  occurrences: ForecastOccurrenceInput[],
  accountId: string,
  actualByDate: Map<string, number> = new Map(),
  /**
   * The money precision of the account's currency
   * (`moneyDecimalsFor(currency.decimalPlaces)`): every delta is in it.
   */
  decimals: number = FIAT_MONEY_DECIMALS,
): {
  byDate: Map<string, number>;
  gaps: BalanceForecastGap[];
  overdue: { count: number; amount: number };
  /** The priced occurrences that touch this account, in the order given. */
  applied: AppliedForecastOccurrence[];
} {
  const byDate = new Map(actualByDate);
  const gaps: BalanceForecastGap[] = [];
  const overdue = { count: 0, amount: 0 };
  const applied: AppliedForecastOccurrence[] = [];
  const addGap = (o: ForecastOccurrenceInput) => {
    if (gaps.some((g) => g.scheduledTransactionId === o.scheduledTransactionId))
      return;
    gaps.push({
      scheduledTransactionId: o.scheduledTransactionId,
      name: o.name,
      reason: o.gapReason ?? "unresolvedSettlementRate",
      fromCurrency: o.gapFromCurrency ?? null,
      toCurrency: o.gapToCurrency ?? null,
      ...(o.gapAccountName !== undefined && { accountName: o.gapAccountName }),
    });
  };

  for (const occurrence of occurrences) {
    if (!touchesAccount(occurrence, accountId)) continue;
    if (occurrence.overdue) overdue.count += 1;
    if (occurrence.amount === null) {
      addGap(occurrence);
      continue;
    }
    const delta = deltaFor(occurrence, accountId, occurrence.amount, decimals);
    if (occurrence.overdue)
      overdue.amount = roundMoney(overdue.amount + delta, decimals);
    applied.push({
      scheduledTransactionId: occurrence.scheduledTransactionId,
      name: occurrence.name,
      originalDate: occurrence.originalDate ?? occurrence.dueDate,
      occurrenceDate: occurrence.occurrenceDate ?? occurrence.dueDate,
      appliedOn: occurrence.dueDate,
      overdue: occurrence.overdue === true,
      amount: delta,
      categoryId: occurrence.categoryId ?? null,
      description: occurrence.description ?? null,
      isSplit: occurrence.isSplit === true,
    });
    // A zero delta contributes nothing, and emitting it would add a flat point
    // to the series for a day on which nothing happens.
    if (delta !== 0) {
      byDate.set(
        occurrence.dueDate,
        roundMoney((byDate.get(occurrence.dueDate) ?? 0) + delta, decimals),
      );
    }
  }
  return { byDate, gaps, overdue, applied };
}

/**
 * Build a forecast balance series from `today` (anchored at `startBalance`)
 * through `horizon`, applying the per-date deltas. Emits a point at today plus
 * one at each date that carries a delta.
 */
export function buildForecastSeries(
  startBalance: number,
  today: string,
  horizon: string,
  deltaByDate: Map<string, number>,
  /** The money precision of the account's currency, as for the deltas. */
  decimals: number = FIAT_MONEY_DECIMALS,
): ForecastPoint[] {
  const dates = [...deltaByDate.keys()]
    .filter((d) => d > today && d <= horizon)
    .sort();
  let balance = roundMoney(startBalance, decimals);
  const series: ForecastPoint[] = [{ date: today, balance }];
  for (const d of dates) {
    balance = roundMoney(balance + (deltaByDate.get(d) ?? 0), decimals);
    series.push({ date: d, balance });
  }
  return series;
}
