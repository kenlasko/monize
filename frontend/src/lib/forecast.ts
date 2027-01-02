import { anniversaryInYear } from '@/lib/payroll-period';
import {
  capDeductionLines,
  categoryLines,
  foreignTransferTargets,
  type PayrollOccurrenceLines,
} from '@/lib/payroll-deduction-lines';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { Account } from '@/types/account';
import { parseLocalDate } from '@/lib/utils';
import { LOAN_LIKE_ACCOUNT_TYPES } from '@/lib/minor-unit-booking';
import { isSpendableAccount } from './spendable-accounts';
import { loanLineCredit, serverPricesAsLoanBill, type LoanProjections } from '@/lib/forecast-loan-credit';
import { advanceSchedule, isOneTime } from '@/lib/frequency';
import {
  estimatedOccurrenceAmount,
  occurrenceFollowsEstimate,
  occurrenceSettlementAccountId,
} from '@/lib/scheduled-effective-amount';
import {
  FIAT_MONEY_DECIMALS,
  fromMoneyUnits,
  moneyDecimalsForCurrency,
  roundMoney,
  roundToEntryPlaces,
  sumMoney,
  toMoneyUnits,
} from '@/lib/format';

/**
 * A running balance is accumulated in integer units of `10^-decimals`, the
 * money precision of the currency it is in (four for fiat and for a balance
 * converted into the reporting currency, a coin's own eight), held in `BigInt`
 * so a long series of 0.1-sized amounts cannot drift and eight places stay
 * exact above 2^53 units. It is rounded once, half away from zero, for
 * display: at the places of the currency the balance is in (a coin wallet's
 * 0.00002500 BTC read 0.00 at cents), two for fiat and for a currency the
 * caller does not name. An unreadable amount contributes nothing.
 */
const toUnits = (amount: number, decimals: number): bigint => {
  const value = Number(amount);
  return Number.isFinite(value) ? toMoneyUnits(value, decimals) : BigInt(0);
};
const unitsToPlaces = (units: bigint, decimals: number, currencyCode?: string): number =>
  roundToEntryPlaces(fromMoneyUnits(units, decimals), currencyCode);

/**
 * The precision of a figure converted into the reporting currency: a coin is
 * never the reporting currency (`docs/specs/money-precision.md` decision 3).
 */
const REPORTING_MONEY_DECIMALS = FIAT_MONEY_DECIMALS;
const NO_LOAN_PROJECTIONS: LoanProjections = new Map();

/**
 * The money precision a set of unconverted balances accumulates at: the widest
 * of their currencies', so no account's amounts are rounded below their own.
 */
function widestMoneyDecimals(accounts: readonly Account[]): number {
  return accounts.reduce(
    (widest, account) => Math.max(widest, moneyDecimalsForCurrency(account.currencyCode)),
    FIAT_MONEY_DECIMALS,
  );
}

/**
 * The one currency a set of balances is drawn in without conversion, or
 * `undefined` when they are converted (into the reader's fiat default) or do
 * not share one.
 */
function unconvertedCurrency(
  accounts: readonly Account[],
  converted: boolean,
): string | undefined {
  if (converted) return undefined;
  const codes = new Set(accounts.map(a => a.currencyCode));
  return codes.size === 1 ? [...codes][0] : undefined;
}

export interface FutureTransaction {
  id: string;
  accountId: string;
  name: string;
  amount: number;
  date: string; // YYYY-MM-DD
}

export type ForecastPeriod = 'week' | 'month' | '90days' | '6months' | 'year';

export interface ForecastTransaction {
  name: string;
  amount: number;
  scheduledTransactionId: string;
  /**
   * The account the amount moved. Only the multi-account forecast populates it,
   * because only there can one point carry transactions from more than one
   * account and the tooltip has to say which.
   */
  accountId?: string;
  /**
   * Set on a scheduled occurrence that fell due before the forecast's first day
   * and was neither posted nor skipped, so it is applied on that day instead
   * (discussion #1784): the recurrence slot it came from, which is the
   * occurrence's identity. Absent on everything dated inside the window.
   */
  overdueOriginalDate?: string;
  /**
   * The amount is the schedule's history estimate for this month (issue
   * #2096), not an entered figure; the tooltip says so.
   */
  estimated?: true;
}

export interface ForecastDataPoint {
  date: string;
  balance: number;
  transactions: ForecastTransaction[];
}

/** One account's line in a multi-account forecast. */
export interface ForecastAccountSeries {
  accountId: string;
  name: string;
}

/**
 * A forecast point covering several accounts at once.
 *
 * `balance` is the "Total of Accounts" figure and is the sum of `balances` --
 * summed from the same rounded per-account values the lines are drawn from, so
 * the total on screen is exactly the total of the lines on screen rather than a
 * separately rounded figure that can sit a cent away from them.
 */
export interface MultiAccountForecastPoint extends ForecastDataPoint {
  balances: Record<string, number>;
}

export interface MultiAccountForecastResult {
  points: MultiAccountForecastPoint[];
  series: ForecastAccountSeries[];
  missingCurrencies: string[];
  /** See `ForecastResult.unknownEstimates`. */
  unknownEstimates?: string[];
  /** See `ForecastResult.unknownLoanCredits`. */
  unknownLoanCredits?: string[];
  /** See `ForecastResult.crossCurrencyCredits`. */
  crossCurrencyCredits?: string[];
}

/**
 * A forecast, plus the currencies that stopped it from being one.
 *
 * `points` is empty when `missingCurrencies` is not: a projected balance is
 * cumulative, so a single missing rate invalidates every day after it, and a
 * short series is not a partial answer here -- it is a wrong one.
 */
export interface ForecastResult {
  points: ForecastDataPoint[];
  missingCurrencies: string[];
  /**
   * The ids of estimated schedules with an occurrence in the window whose
   * estimate is unknown (no payment history, or no rate to convert it): a
   * different gap from a missing display rate, with a different repair, so it
   * is reported apart. `points` is empty when it is not, for the same reason.
   * Absent means none.
   */
  unknownEstimates?: string[];
  /**
   * The ids of loan bills whose credit to the loan account is unknown after
   * the next occurrence: the principal is priced per occurrence by the server
   * (`loanProjections`), and its projection is missing or cannot state it.
   * `points` is empty when it is not. Absent means none.
   */
  unknownLoanCredits?: string[];
  /**
   * The ids of schedules with a transfer line into an account in another
   * currency: the amount that lands is fixed when the payment posts, so no rate
   * the reader can add makes it known. `points` is empty when it is not. Absent
   * means none.
   */
  crossCurrencyCredits?: string[];
}

export const FORECAST_PERIOD_DAYS: Record<ForecastPeriod, number> = {
  week: 7,
  month: 30,
  '90days': 90,
  '6months': 180,
  year: 365,
};

export const FORECAST_PERIOD_LABELS: Record<ForecastPeriod, string> = {
  week: '7D',
  month: '30D',
  '90days': '90D',
  '6months': '6M',
  year: '1Y',
};

// Get granularity in days for each period to limit data points
function getGranularity(period: ForecastPeriod): number {
  switch (period) {
    case 'week':
    case 'month':
      return 1; // Daily
    case '90days':
      return 3; // Every 3 days
    case '6months':
    case 'year':
      return 7; // Weekly
  }
}

function formatDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * A schedule as the forecast walks it. `skippedSlots` is the What If planner's
 * (docs/specs/bills-what-if.md section 3): payments that will not happen. Their
 * slots are walked and counted like any other and emit nothing. No schedule the
 * server sent carries it.
 */
export interface ForecastSchedule extends ScheduledTransaction {
  skippedSlots?: readonly string[];
}

/** One occurrence produced for the forecast. */
interface Occurrence {
  date: string;
  amount: number;
  /**
   * The occurrence's FX-dependent cash amount could not be resolved (issue
   * #1167): a base or override investment line whose current settlement rate is
   * unknown. A cumulative forecast withholds the whole series when any occurrence
   * is unknown, so the flag travels per-occurrence rather than per-schedule -- an
   * override can be unknown while the base schedule is not, and vice versa.
   */
  unknown: boolean;
  /**
   * The recurrence slot this occurrence came from (before any override moved
   * it or an overdue carry placed it on the first day): the cursor occurrence is
   * the one whose slot is the schedule's `nextDueDate`.
   */
  slotDate?: string;
  /**
   * The transfer lines of this occurrence's split (an override's own when it
   * replaces them). Each credits its target account by the negated amount; the
   * all-accounts view counts only `amount` minus these.
   */
  transferLines?: TransferLine[];
  /** An override states this occurrence's own split lines, so they stand as stated. */
  ownLines?: boolean;
  /** See `ForecastTransaction.overdueOriginalDate`. */
  overdueOriginalDate?: string;
  /**
   * The day the occurrence falls on before any overdue carry: the day its
   * deductions are spent against the room (`spendPayrollDeductions`).
   */
  spendDate?: string;
  /** An override states the amount: it spends room but takes no add-back. */
  stated?: boolean;
  /** Held at 0, or posting no lines this once: there is nothing to deduct on. */
  deductsNothing?: boolean;
  /** Has an investment line: the posting caps none of its deductions. */
  uncapped?: boolean;
  /** What the deduction rules added to the amount, or took from it. */
  payrollChange?: number;
  /** What each ruled category deducts on this occurrence, once the room is spent. */
  deductions?: PayrollOccurrenceLines;
  /**
   * Priced from the schedule's history estimate (issue #2096). With `unknown`,
   * the estimate itself is unknown, which the builders report as an unknown
   * estimate rather than a missing rate.
   */
  estimated?: boolean;
}

/**
 * How many steps one schedule's recurrence is walked. The backend's expander
 * stops at the same count (`OCCURRENCE_WALK_GUARD` in
 * `backend/src/common/scheduled-occurrences.ts`), so a schedule overdue for
 * years is cut at the same occurrence on the Bills chart and the account card.
 */
const MAX_OCCURRENCE_STEPS = 2000;

/**
 * How many days before the forecast's first day an occurrence that was neither
 * posted nor skipped is still carried as owed (discussion #1784). Older ones are
 * read as forgotten and left out, so a stale schedule moves the forecast by at
 * most this window's occurrences. The backend uses the same window
 * (`OVERDUE_CARRY_DAYS` in `backend/src/common/scheduled-occurrences.ts`).
 */
export const OVERDUE_CARRY_DAYS = 31;

/**
 * Does this override carry an embedded investment split? Such an override is
 * FX-sensitive (issue #1167 F5-2) and projects its server-resolved
 * `investmentForecastAmount`, not its stale stored `amount`.
 */
function overrideHasInvestmentSplits(
  override: { splits?: { splitKind?: string; investment?: unknown }[] | null },
): boolean {
  return (
    override.splits?.some(
      s => s.investment != null || s.splitKind === 'investment',
    ) ?? false
  );
}

interface OverrideLookup {
  overrideDate: string;
  amount: number | null;
  isSplit?: boolean | null;
  hasInvestmentSplits: boolean;
  investmentForecastAmount?: number | null;
  /** The override's own transfer lines when it replaces the split; `null` otherwise. */
  transferLines: TransferLine[] | null;
}

/** A split line that moves money into another of the user's accounts. */
interface TransferLine {
  accountId: string;
  categoryId?: string | null;
  amount: number;
  /**
   * What an override line states the target receives, unsigned, with the
   * currency pair the server stored it for (INV-SCHEDSPLITFX-002). A
   * template line has none.
   */
  received?: { amount: number; from: string; to: string };
}

function transferLinesOf(
  lines:
    | {
        transferAccountId?: string | null;
        categoryId?: string | null;
        amount: number | string;
        transferTargetAmount?: number | string | null;
        transferTargetFromCurrency?: string | null;
        transferTargetToCurrency?: string | null;
      }[]
    | null
    | undefined,
): TransferLine[] {
  return (lines ?? []).flatMap(l =>
    l.transferAccountId
      ? [
          {
            accountId: l.transferAccountId,
            categoryId: l.categoryId,
            amount: Number(l.amount),
            ...(l.transferTargetAmount !== undefined &&
            l.transferTargetAmount !== null &&
            l.transferTargetFromCurrency &&
            l.transferTargetToCurrency
              ? {
                  received: {
                    amount: Number(l.transferTargetAmount),
                    from: l.transferTargetFromCurrency,
                    to: l.transferTargetToCurrency,
                  },
                }
              : {}),
          },
        ]
      : [],
  );
}

/**
 * What the transfer lines of one occurrence credit `target`, in ITS currency,
 * when every one of them states a received amount that still applies: the
 * figure's pair is the schedule's currency and the target's (the rule the
 * server posts by, INV-SCHEDSPLITFX-002). `null` when any line states none,
 * so the caller withholds the credit as it always has; never a conversion of
 * the line amount, which is in the source's currency.
 */
function statedLineCredit(
  tx: ScheduledTransaction,
  target: Account,
  lines: readonly TransferLine[],
): number | null {
  const into = lines.filter(l => l.accountId === target.id);
  if (into.length === 0) return null;
  const credits: number[] = [];
  for (const line of into) {
    const stated = line.received;
    if (!stated || stated.from !== tx.currencyCode || stated.to !== target.currencyCode) return null;
    // Unsigned: it arrives when the line takes money out of the source.
    credits.push(line.amount < 0 ? stated.amount : -stated.amount);
  }
  return sumMoney(credits, moneyDecimalsForCurrency(target.currencyCode));
}

interface DeductionPool {
  /** The maximum the pool refills to at the next reset, and every one after it. */
  nextMaximum: number;
  /** The current period's maximum, which the room never exceeds. */
  maximum: number;
  /**
   * The maximum less what the year has collected: below 0 when it collected
   * too much, above the maximum when it paid back more than it took. The room
   * is this figure clamped (`poolRoom`), as the server clamps `remaining`.
   */
  uncollected: number;
  nextResetOn: string;
  /** The current period's first day: an occurrence before it belongs to a closed period. */
  periodStart: string;
  /** The anchor the resets are anniversaries of; absent on an older read model. */
  resetDate?: string;
}

/** The room a paycheque may still deduct: the server's `remainingRoom`. */
const poolRoom = (pool: DeductionPool) => Math.min(pool.maximum, Math.max(0, pool.uncollected));

/**
 * The first reset after `date`: the anniversary of `resetDate`'s month and day,
 * the day clamped to the month (`anniversaryInYear`), so a leap-day anchor
 * returns to the 29th in a leap year as the server's does. Worked out from the
 * date itself, never stepped to year by year: a date is the user's to type, and
 * years are compared as text, where 10000 comes before 9999 and a walk to it
 * would never end.
 */
function resetAfter(resetDate: string, date: string): string {
  const year = Number(date.split('-')[0]);
  const sameYear = anniversaryInYear(resetDate, year);
  return sameYear > date ? sameYear : anniversaryInYear(resetDate, year + 1);
}

/** Code-unit order, the same in every locale and on the server. */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A positive expected figure, else `null`. */
const positiveFigure = (value: number | null | undefined) =>
  value != null && Number(value) > 0 ? Number(value) : null;

/**
 * A bill's rules the projection can spend: those the bill's own lines supply,
 * and those with a positive expected figure this period or next (spec section
 * 11), so a deduction that starts only at the reset is still projected from it.
 */
function spendableRules(transaction: ScheduledTransaction) {
  return (transaction.payrollDeductions ?? [])
    .map(r => ({ ...r, own: categoryLines(transaction.splits ?? [], r.categoryId) }))
    .filter(
      r =>
        r.expectedSource === 'line' ||
        positiveFigure(r.expectedPerPaycheque) !== null ||
        positiveFigure(r.nextPeriod?.expectedPerPaycheque) !== null,
    )
    .map(r => ({
      key: `${r.categoryId}|${r.currencyCode}`,
      // The rule's money precision: its currency's (a payroll bill is fiat,
      // so four, as it has always been).
      decimals: moneyDecimalsForCurrency(r.currencyCode),
      categoryId: r.categoryId,
      expected: positiveFigure(r.expectedPerPaycheque) ?? 0,
      // From the reset on, the next period's figure (spec section 11); an
      // older read model kept one figure for every period.
      nextExpected:
        r.nextPeriod?.expectedPerPaycheque != null
          ? Number(r.nextPeriod.expectedPerPaycheque)
          : (positiveFigure(r.expectedPerPaycheque) ?? 0),
      // The category's own lines on the template, which say what it already
      // deducts; without any, the figure alone: the line's, or nothing when it
      // was entered because the line is absent.
      templateLines:
        r.own.length > 0
          ? r.own
          : [{ amount: r.expectedSource === 'line' ? 0 - (positiveFigure(r.expectedPerPaycheque) ?? 0) : 0 }],
      fromLines: r.expectedSource === 'line',
      nextMaximum: Number(r.nextPeriod?.yearlyMaximum ?? r.yearlyMaximum),
      maximum: Number(r.yearlyMaximum),
      uncollected: roundMoney(Number(r.yearlyMaximum) - Number(r.paidToDate), moneyDecimalsForCurrency(r.currencyCode)),
      foreignTargets: foreignTransferTargets(transaction.splits ?? [], r.categoryId, r.currencyCode),
      nextResetOn: r.nextResetOn,
      periodStart: r.periodStart,
      resetDate: r.resetDate,
    }));
}

/** A transfer to an account in another currency, as an edited line states it or else as the template's does. */
const isForeignTransfer = (line: TransferLine, rule: ReturnType<typeof spendableRules>[number]) =>
  line.received ? line.received.to !== line.received.from : rule.foreignTargets.includes(line.accountId);

/**
 * What the category's lines come to with `room` left: the template's own, or
 * the entered figure on one line that is no refund, the lowest id: a bill's
 * lines are read in any order. Without such a line
 * it follows the template's, taken from the room before a refund gives any
 * back, since the posting has no line to deduct it on.
 */
function occurrenceLines(rule: ReturnType<typeof spendableRules>[number], expected: number, room: number, uncapped = false): number[] {
  const template = rule.templateLines.map(line => line.amount);
  if (rule.fromLines) return uncapped ? template : capDeductionLines(template, room, rule.decimals);
  const [open] = rule.templateLines
    .filter(line => line.amount <= 0)
    .sort((a, b) => compareText(a.id ?? '', b.id ?? ''));
  if (!open) return [...template, ...capDeductionLines([0 - expected], room, rule.decimals)];
  const lines = rule.templateLines.map(line => (line === open ? 0 - expected : line.amount));
  return capDeductionLines(lines, room, rule.decimals);
}

/**
 * The room under each yearly maximum, pooled per category and currency across
 * every bill that names it (docs/specs/payroll-deductions.md decision 7). Two
 * paycheques (a mid-month and a month-end) deducting to the same category draw
 * down one maximum, as the ledger's category-wide paid figure does on the
 * server. Where their rules differ, the lower ceiling and the earlier reset
 * bind: the projection errs towards collecting, as the posting cap does.
 */
function buildDeductionPools(transactions: ScheduledTransaction[]): Map<string, DeductionPool> {
  const pools = new Map<string, DeductionPool>();
  for (const tx of transactions) {
    if (!tx.isActive) continue;
    for (const rule of spendableRules(tx)) {
      const pool = pools.get(rule.key);
      if (!pool) {
        pools.set(rule.key, {
          nextMaximum: rule.nextMaximum,
          maximum: rule.maximum,
          uncollected: rule.uncollected,
          nextResetOn: rule.nextResetOn,
          periodStart: rule.periodStart,
          resetDate: rule.resetDate,
        });
      } else {
        pool.nextMaximum = Math.min(pool.nextMaximum, rule.nextMaximum);
        pool.maximum = Math.min(pool.maximum, rule.maximum);
        pool.uncollected = Math.min(pool.uncollected, rule.uncollected);
        if (rule.periodStart < pool.periodStart) pool.periodStart = rule.periodStart;
        if (rule.nextResetOn < pool.nextResetOn) {
          pool.nextResetOn = rule.nextResetOn;
          pool.resetDate = rule.resetDate;
        }
      }
    }
  }
  return pools;
}

/**
 * Spend the payroll deductions of every bill against the pooled room, in date
 * order across bills (INV-PAYROLL-003).
 *
 * Each pool starts from the server's `paidToDate` -- what the ledger holds
 * against the yearly maximum as of today -- and every occurrence
 * walked spends the bill's own expected deduction against it. The occurrence
 * is then projected at the template's amount, less what the template already
 * deducts for the category (its line, or nothing when the figure was entered
 * because the line is absent or zero), plus what will be deducted: so a bill
 * whose line was zeroed at this year's maximum stays where it is until the
 * reset and drops by the deduction from the first paycheque after it, and a
 * bill whose line still deducts rises by what the room cannot cover. An
 * override that states its amount is projected as stated and still spends,
 * unless it holds the payment at 0 with no lines: nothing is deducted then,
 * nor from one that posts the bill's amount without its lines. An estimated
 * amount is likewise what is paid, and a split with an investment line keeps
 * its deductions whole, as the posting does.
 * An occurrence on or after the reset date refills the pool to the next
 * period's maximum first, and spends the next period's expected figure
 * (spec section 11); one dated inside a closed period (an overdue paycheque from before
 * the current period) neither spends the pool nor changes. A rule with no
 * expected figure projects nothing, and a bill without rules walks
 * unchanged. Mutates the occurrences in place.
 */
function spendPayrollDeductions(
  transactions: ScheduledTransaction[],
  occurrencesById: Map<string, Occurrence[]>,
): void {
  const pools = buildDeductionPools(transactions);
  if (pools.size === 0) return;
  const walk: {
    id: string;
    occurrence: Occurrence;
    rules: ReturnType<typeof spendableRules>;
    decimals: number;
  }[] = [];
  const seen = new Set<string>();
  for (const tx of transactions) {
    if (seen.has(tx.id)) continue;
    seen.add(tx.id);
    const rules = spendableRules(tx);
    if (rules.length === 0) continue;
    for (const occurrence of occurrencesById.get(tx.id) ?? []) {
      if (occurrence.spendDate !== undefined && !occurrence.deductsNothing) {
        walk.push({ id: tx.id, occurrence, rules, decimals: moneyDecimalsForCurrency(tx.currencyCode) });
      }
    }
  }
  // Two bills on one day spend in id order, whatever order a surface lists them
  // in: the server's walk does the same.
  walk.sort((a, b) => compareText(a.occurrence.spendDate as string, b.occurrence.spendDate as string) || compareText(a.id, b.id));
  for (const { occurrence, rules, decimals } of walk) {
    const dateKey = occurrence.spendDate as string;
    let delta = 0;
    const deductions: PayrollOccurrenceLines = {};
    const answer = (rule: (typeof rules)[number], amounts: readonly number[]) =>
      rule.templateLines.forEach((line, index) => {
        if (line.id) deductions[line.id] = amounts[index];
      });
    for (const rule of rules) {
      const pool = pools.get(rule.key) as DeductionPool;
      if (dateKey < pool.periodStart) {
        answer(rule, rule.templateLines.map(line => line.amount));
        continue;
      }
      if (dateKey >= pool.nextResetOn) {
        pool.maximum = pool.nextMaximum;
        pool.uncollected = pool.nextMaximum;
        // Without the anchor (an older read model) the last reset stands in for it.
        pool.nextResetOn = resetAfter(pool.resetDate ?? pool.nextResetOn, dateKey);
      }
      const expected = dateKey >= rule.nextResetOn ? rule.nextExpected : rule.expected;
      const lines = occurrenceLines(rule, expected, poolRoom(pool), occurrence.uncapped);
      const booked = sumMoney(lines, rule.decimals);
      // Never capped, but the year-to-date counts them.
      const transfers = (occurrence.transferLines ?? [])
        .filter(line => line.categoryId === rule.categoryId && isForeignTransfer(line, rule))
        .map(line => line.amount);
      pool.uncollected = sumMoney([pool.uncollected, booked, ...transfers], rule.decimals);
      answer(rule, lines);
      // An estimate is what past paycheques paid, their deductions taken.
      if (!occurrence.stated && !occurrence.estimated) delta = sumMoney([delta, booked, ...rule.templateLines.map(line => 0 - line.amount)], rule.decimals);
    }
    occurrence.deductions = deductions;
    occurrence.payrollChange = roundMoney(delta, decimals);
    occurrence.amount = roundMoney(occurrence.amount + roundMoney(delta, decimals), decimals);
  }
}

/** Local midnight of the user's day (`todayYmd`); the browser's day when omitted. */
function startOfUserDay(todayYmd?: string): Date {
  const day = todayYmd ? parseLocalDate(todayYmd) : new Date();
  day.setHours(0, 0, 0, 0);
  return day;
}

/**
 * The schedule as `schedules` holds it: an editor drawn from another read of
 * the bill would not know the line ids `projectPayrollOccurrence` answers in.
 */
export function currentSchedule(
  schedules: readonly ScheduledTransaction[],
  schedule: ScheduledTransaction,
): ScheduledTransaction {
  return schedules.find(t => t.id === schedule.id) ?? schedule;
}

/**
 * What each ruled category's lines come to on one occurrence of `billId`
 * falling on `dateKey`, with every bill's earlier occurrences spent first;
 * `null` when the bill has no spendable rule or no occurrence on that day.
 * `slotKey` tells two payments on one day apart. The occurrence editor opens
 * on these lines, so what it shows is what the forecast projects and the
 * posting will cap to.
 */
export function projectPayrollOccurrence(
  transactions: ScheduledTransaction[],
  billId: string,
  dateKey: string,
  todayYmd?: string,
  slotKey?: string,
): PayrollOccurrenceLines | null {
  const bill = transactions.find(t => t.id === billId);
  if (!bill || spendableRules(bill).length === 0) return null;
  const today = startOfUserDay(todayYmd);
  const endDate = parseLocalDate(dateKey);
  endDate.setHours(0, 0, 0, 0);
  // An overdue payment's own day is before today, and what is overdue with it.
  const startDate = endDate < today ? endDate : today;
  const occurrences = generateAllOccurrences(transactions, startDate, endDate, { carryOverdue: true });
  const occurrence = (occurrences.get(billId) ?? []).find(
    o => o.spendDate === dateKey && (slotKey === undefined || o.slotDate === slotKey),
  );
  return occurrence?.deductions ?? null;
}

/**
 * The occurrences of every schedule in the window, keyed by schedule id, with
 * the payroll deductions spent across all of them. Every surface generates
 * through this so two bills sharing a deduction category see one room, even
 * when the surface then reads only one account's bills.
 */
function generateAllOccurrences(
  transactions: ScheduledTransaction[],
  startDate: Date,
  endDate: Date,
  options: { carryOverdue?: boolean } = {},
): Map<string, Occurrence[]> {
  const byId = new Map<string, Occurrence[]>();
  for (const tx of transactions) {
    if (!byId.has(tx.id)) byId.set(tx.id, generateOccurrences(tx, startDate, endDate, options));
  }
  spendPayrollDeductions(transactions, byId);
  return byId;
}

/**
 * Every occurrence of one schedule in the window, as the day it falls on (an
 * override's date when it moved it) and the recurrence slot it came from (the
 * key of its override). Occurrences before `startDate` are left out, not
 * carried. For a surface that prices each occurrence itself.
 */
export function scheduleOccurrenceSlots(
  transaction: ScheduledTransaction,
  startDate: Date,
  endDate: Date,
): { date: string; slotDate: string }[] {
  return generateOccurrences(transaction, startDate, endDate).map((o) => ({
    date: o.date,
    slotDate: o.slotDate as string,
  }));
}

/**
 * What the payroll deduction rules add to each occurrence's amount from
 * `startDate`, or take from it, by schedule id and slot; one they leave alone is
 * absent. For a surface that prices each occurrence itself.
 */
export function payrollChangesBySlot(
  transactions: ScheduledTransaction[],
  startDate: Date,
  endDate: Date,
): ReadonlyMap<string, ReadonlyMap<string, number>> {
  if (!transactions.some(t => t.payrollDeductions?.length)) return new Map();
  const occurrences = generateAllOccurrences(transactions, startDate, endDate, { carryOverdue: true });
  return new Map(
    [...occurrences].map(([id, list]) => [
      id,
      new Map(list.flatMap(o => (o.payrollChange ? [[o.slotDate as string, o.payrollChange] as const] : []))),
    ]),
  );
}

/** A payment still to come, as the forecast projects it. */
export interface PendingOccurrence {
  /** The recurrence slot, the key of its override. */
  slotDate: string;
  /** The day it falls on. */
  date: string;
  /** What it moves the account it settles in by; `null` when that is not known. */
  amount: number | null;
}

/**
 * The payments one schedule still has to come, in slot order: `through` the
 * first one on or after a day, or the next `count`. Each is on the day and at
 * the amount the forecast would draw it at, an overdue one on its own day.
 * Payroll add-backs, which depend on every other bill, are not in the amount.
 */
export function pendingOccurrences(
  transaction: ForecastSchedule,
  accountsById: ReadonlyMap<string, Account>,
  reach: { through: string } | { count: number },
): PendingOccurrence[] {
  const normalized = normalizeInvestmentForForecast(transaction, new Map(accountsById));
  // Every day there is, so no payment is left out for where an edit put it.
  const [start, end] = [new Date(1000, 0, 1), new Date(9999, 11, 31)];
  const walk = 'count' in reach ? { maxSteps: reach.count } : { throughSlot: reach.through };
  return generateOccurrences(normalized, start, end, walk).map((o) => ({
    slotDate: o.slotDate as string,
    date: o.date,
    amount: o.unknown ? null : o.amount,
  }));
}

/**
 * Generate all occurrence dates for a scheduled transaction within a date range.
 * Uses override data (amount, date) from futureOverrides for each occurrence.
 *
 * With `carryOverdue`, an occurrence whose date (after any override) is before
 * `startDate`, by at most `OVERDUE_CARRY_DAYS`, is not dropped but placed ON
 * `startDate` and marked with its slot (discussion #1784). Posting or skipping
 * an occurrence advances `nextDueDate`, so every slot walked from there is one
 * nobody has posted or skipped: the bill is still owed, and a forecast that left
 * it out showed money that will not be there. The cash-flow forecasts carry;
 * `getProjectedBalanceAtDate` does not.
 *
 * `maxSteps` and `throughSlot` (the first slot on or after it is the last one
 * walked) end the walk early, for a caller that wants the next payments rather
 * than the ones of a period.
 */
function generateOccurrences(
  transaction: ForecastSchedule,
  startDate: Date,
  endDate: Date,
  {
    carryOverdue = false,
    maxSteps = MAX_OCCURRENCE_STEPS,
    throughSlot,
  }: { carryOverdue?: boolean; maxSteps?: number; throughSlot?: string } = {},
): Occurrence[] {
  const occurrences: Occurrence[] = [];

  if (!transaction.isActive) return occurrences;
  const skipped = new Set(transaction.skippedSlots);

  const startTime = startDate.getTime();
  const endTime = endDate.getTime();
  const startKey = formatDateKey(startDate);
  const carryFrom = new Date(startDate);
  carryFrom.setDate(carryFrom.getDate() - OVERDUE_CARRY_DAYS);
  const carryFromTime = carryFrom.getTime();

  // Where an occurrence falling on `effectiveTime` lands in this window, or
  // `null` when it is outside it. Before the window it is overdue: carried onto
  // the first day when asked to, only while the window has a first day, and
  // only from the last `OVERDUE_CARRY_DAYS`.
  const place = (
    effectiveTime: number,
    effectiveKey: string,
    slotKey: string,
  ): { date: string; overdueOriginalDate?: string } | null => {
    if (effectiveTime > endTime) return null;
    if (effectiveTime >= startTime) return { date: effectiveKey };
    if (!carryOverdue || startTime > endTime) return null;
    if (effectiveTime < carryFromTime) return null;
    return { date: startKey, overdueOriginalDate: slotKey };
  };
  const txEndDate = transaction.endDate ? parseLocalDate(transaction.endDate) : null;
  const txEndTime = txEndDate ? txEndDate.getTime() : null;

  let currentDate = parseLocalDate(transaction.nextDueDate);
  let remainingOccurrences = transaction.occurrencesRemaining;
  const baseAmount = Number(transaction.amount);
  // Base-schedule FX unknown (parent-investment rate, or embedded-split effective
  // total). Every base occurrence inherits it; so does an override that falls
  // through to the base amount.
  const baseUnknown = hasUnknownForecastRate(transaction);

  // Build override lookup map: originalDate -> override
  const overrideMap = new Map<string, OverrideLookup>();
  const toLookup = (o: {
    overrideDate?: string;
    amount: number | null;
    isSplit?: boolean | null;
    splits?:
      | {
          splitKind?: string;
          investment?: unknown;
          transferAccountId?: string | null;
          categoryId?: string | null;
          amount: number;
          transferTargetAmount?: number | null;
          transferTargetFromCurrency?: string | null;
          transferTargetToCurrency?: string | null;
        }[]
      | null;
    investmentForecastAmount?: number | null;
  }): OverrideLookup => ({
    // An override that does not restate the lines inherits the template's.
    transferLines:
      o.isSplit === true && o.splits?.length
        ? transferLinesOf(o.splits)
        : o.isSplit === false
          ? []
          : null,
    // `overrideDate` may be absent on a fallback nextOverride fixture; downstream
    // treats an absent date as "same date" (uses the occurrence's own date).
    overrideDate: o.overrideDate ? o.overrideDate.split('T')[0] : '',
    amount: o.amount,
    isSplit: o.isSplit,
    hasInvestmentSplits: overrideHasInvestmentSplits(o),
    investmentForecastAmount: o.investmentForecastAmount,
  });
  if (transaction.futureOverrides) {
    for (const o of transaction.futureOverrides) {
      const origKey = o.originalDate.split('T')[0];
      overrideMap.set(origKey, toLookup(o));
    }
  }
  // Also include nextOverride as fallback (in case futureOverrides is not populated)
  if (transaction.nextOverride && !overrideMap.has(transaction.nextDueDate)) {
    overrideMap.set(transaction.nextDueDate, toLookup(transaction.nextOverride));
  }

  // Resolve the effective amount and unknown flag for one occurrence, given the
  // override that applies to it (if any). An investment override -- one carrying
  // investment splits (#1167 F5-2), OR any override of a top-level investment
  // schedule whose quantity/price/total posting honours (#1167 R6 F3) -- projects
  // its server-resolved effective total; a non-investment override uses its stored
  // scalar; a base occurrence uses the base amount.
  const baseIsInvestment = transaction.isInvestment === true;
  const baseLines = transaction.isSplit ? transferLinesOf(transaction.splits) : [];
  // The template's lines are inherited unless the override says it has none:
  // held back at 0, or the bill's own amount posted as one plain row.
  const deductsNothing = (override: OverrideLookup | undefined): boolean => {
    if (!override || (override.isSplit ?? transaction.isSplit)) return false;
    return override.amount == null ? !!transaction.isSplit : Number(override.amount) === 0;
  };
  const baseHasInvestmentLine = (transaction.splits ?? []).some(line => !!line.investmentAction);
  const hasInvestmentLine = (override: OverrideLookup | undefined): boolean =>
    override?.transferLines != null ? !!override.hasInvestmentSplits : baseHasInvestmentLine;
  const linesFor = (override: OverrideLookup | undefined): TransferLine[] =>
    override?.transferLines ?? baseLines;
  const resolveOccurrence = (
    override: OverrideLookup | undefined,
    dateKey: string,
  ): { amount: number; unknown: boolean; stated: boolean; estimated?: boolean } => {
    // An estimated schedule (issue #2096) prices each occurrence the override
    // does not state at the estimate for the month it falls in; an unknown
    // estimate is unknown, never the stored snapshot.
    if (
      occurrenceFollowsEstimate(
        transaction,
        override ? { amount: override.amount, isSplit: override.isSplit ?? null } : null,
      )
    ) {
      const estimate = estimatedOccurrenceAmount(transaction, dateKey);
      return estimate == null
        ? { amount: 0, unknown: true, stated: false, estimated: true }
        : { amount: estimate, unknown: false, stated: false, estimated: true };
    }
    if (override && (baseIsInvestment || override.hasInvestmentSplits)) {
      if (override.investmentForecastAmount == null) {
        return { amount: 0, unknown: true, stated: true };
      }
      return { amount: override.investmentForecastAmount, unknown: false, stated: true };
    }
    if (override && override.amount != null) {
      return { amount: Number(override.amount), unknown: false, stated: true };
    }
    // No override, or an override that reuses the base amount.
    return { amount: baseAmount, unknown: baseUnknown, stated: false };
  };

  // Deductions are spent later, across every bill (`spendPayrollDeductions`):
  // the occurrence records the day it falls on and whether an override stated
  // its amount, which is projected as stated and still spends.
  const withDeductions = (
    resolved: { amount: number; unknown: boolean; stated: boolean; estimated?: boolean },
    dateKey: string,
  ): Pick<Occurrence, 'amount' | 'unknown' | 'spendDate' | 'stated' | 'estimated'> => ({
    amount: resolved.amount,
    unknown: resolved.unknown,
    spendDate: dateKey,
    stated: resolved.stated,
    ...(resolved.estimated && { estimated: true }),
  });

  // A one-time schedule (ONCE, or a Custom row without a rule that can step):
  // just check whether its one date is in range.
  if (isOneTime(transaction)) {
    const slotKey = formatDateKey(currentDate);
    const override = overrideMap.get(slotKey);
    const effectiveDate = override?.overrideDate ? parseLocalDate(override.overrideDate) : currentDate;
    const effectiveTime = effectiveDate.getTime();
    const effectiveKey = formatDateKey(effectiveDate);
    const placed = place(effectiveTime, effectiveKey, slotKey);
    if (placed && !skipped.has(slotKey) && (!txEndTime || effectiveTime <= txEndTime)) {
      occurrences.push({
        ...placed,
        ...withDeductions(resolveOccurrence(override, effectiveKey), effectiveKey),
        slotDate: slotKey,
        transferLines: linesFor(override),
        ownLines: override?.transferLines != null,
        deductsNothing: deductsNothing(override),
        uncapped: hasInvestmentLine(override),
      });
    }
    return occurrences;
  }

  // How far the slots are walked: past the window's end when an override moved
  // a later one back into it, as the backend's expander does (`walkThrough`).
  let walkEndTime = endTime;
  for (const [slotKey, { overrideDate }] of overrideMap) {
    if (!overrideDate || parseLocalDate(overrideDate).getTime() > endTime) continue;
    walkEndTime = Math.max(walkEndTime, parseLocalDate(slotKey).getTime());
  }

  // Generate occurrences until we pass the end date or run out of occurrences
  let iterations = 0;

  while (iterations < Math.min(maxSteps, MAX_OCCURRENCE_STEPS)) {
    iterations++;
    const currentDateKey = formatDateKey(currentDate);

    if (currentDate.getTime() > walkEndTime) break;

    // Check if we've exceeded the transaction's end date
    if (txEndTime && currentDate.getTime() > txEndTime) break;

    // Check if we've used all occurrences
    if (remainingOccurrences !== null && remainingOccurrences <= 0) break;

    // Check for override on this occurrence
    const override = overrideMap.get(currentDateKey);
    const effectiveDate = override?.overrideDate && override.overrideDate !== currentDateKey
      ? parseLocalDate(override.overrideDate)
      : currentDate;
    const effectiveTime = effectiveDate.getTime();
    const effectiveDateKey = override?.overrideDate && override.overrideDate !== currentDateKey
      ? formatDateKey(effectiveDate)
      : currentDateKey;
    // Only include if effective date is within our forecast range (or, when
    // carrying, before it)
    const placed = place(effectiveTime, effectiveDateKey, currentDateKey);
    if (placed && !skipped.has(currentDateKey)) {
      occurrences.push({
        ...placed,
        ...withDeductions(resolveOccurrence(override, effectiveDateKey), effectiveDateKey),
        slotDate: currentDateKey,
        transferLines: linesFor(override),
        ownLines: override?.transferLines != null,
        deductsNothing: deductsNothing(override),
        uncapped: hasInvestmentLine(override),
      });
    }

    // Every slot walked is one occurrence of the count, wherever it falls --
    // the backend's expander counts the same way. Counting only the ones inside
    // the window let an overdue slot leave the count untouched, so a schedule
    // with one occurrence left projected one more after it.
    if (remainingOccurrences !== null) {
      remainingOccurrences--;
    }
    if (throughSlot !== undefined && currentDateKey >= throughSlot) break;

    // Calculate next date based on frequency
    currentDate = advanceSchedule(currentDate, transaction);
  }

  return occurrences;
}

/**
 * Check if a scheduled transaction is a transfer (affects two accounts, net zero for "all accounts" view)
 */
function isTransfer(transaction: ScheduledTransaction): boolean {
  // A split with a transfer line is NOT one: its category lines are real
  // income/expense, and only its transfer lines are internal (`transferLines`).
  return !!(transaction.isTransfer && transaction.transferAccountId);
}

/**
 * Why the credit of a split's transfer line into `target` cannot be stated, or
 * `null` when it can (the backend reports the same cases).
 *  - `crossCurrency`: the line is in the SOURCE's currency and arrives in the
 *    target's at a rate fixed when it posts (`crossCurrencyTransfer`).
 *  - `loan`: the server prices a managed loan bill's principal per occurrence,
 *    so only the cursor occurrence carries the template's or the override's
 *    line; every later one is read from the server's projection
 *    (`loanLineCredit`). A schedule the server does not re-price (an
 *    investment, or a foreign-currency one it declines) keeps its lines.
 */
function unpricedLineCredit(
  tx: ScheduledTransaction,
  target: Account,
  occ: Pick<Occurrence, 'slotDate'>,
): 'crossCurrency' | 'loan' | null {
  if (tx.currencyCode && tx.currencyCode !== target.currencyCode) return 'crossCurrency';
  const repricedByServer =
    !tx.isInvestment && !(tx.originalCurrencyCode && tx.originalAmount != null);
  // The cursor is the occurrence whose slot is `nextDueDate` (what the server's
  // `projected()` keys on), not the first in the list: an overdue carry or a
  // window without carry shifts the index.
  const isCursor =
    occ.slotDate === undefined || occ.slotDate === (tx.nextDueDate ?? '').split('T')[0];
  if (!isCursor && repricedByServer && LOAN_LIKE_ACCOUNT_TYPES.has(target.accountType)) {
    return 'loan';
  }
  return null;
}

// Use the same moved dates and overdue carry as both forecast builders.
export function loanBillIdsForForecast(
  bills: readonly ScheduledTransaction[],
  accounts: readonly Account[],
  accountIds: readonly string[],
  period: ForecastPeriod,
  todayYmd: string,
): string[] {
  const targets = accounts.filter((a) =>
    accountIds.includes(a.id) && LOAN_LIKE_ACCOUNT_TYPES.has(a.accountType),
  );
  if (!targets.length) return [];
  const start = startOfUserDay(todayYmd);
  const end = new Date(start);
  end.setDate(end.getDate() + FORECAST_PERIOD_DAYS[period]);
  return bills
    .filter((tx) => tx.isActive && serverPricesAsLoanBill(tx) && targets.some((a) => hasLineInto(tx, a.id)))
    .filter((tx) =>
      generateOccurrences(tx, start, end, { carryOverdue: true }).some((occ) =>
        targets.some((target) =>
          occ.transferLines?.some((line) => line.accountId === target.id) &&
          unpricedLineCredit(tx, target, occ) === 'loan',
        ),
      ),
    )
    .map((tx) => tx.id)
    .sort();
}

/**
 * Whether a bill pays into a loan or mortgage among `accountIds` through a split
 * line, whose size the server works out from the bill as it is stored: a
 * changed copy of the bill has no known credit there (INV-LOAN-009).
 */
export function paysLoanAmong(
  bill: ScheduledTransaction,
  accounts: readonly Account[],
  accountIds: readonly string[],
): boolean {
  return accounts.some(
    (a) => accountIds.includes(a.id) && LOAN_LIKE_ACCOUNT_TYPES.has(a.accountType) && hasLineInto(bill, a.id),
  );
}

/** Whether a split schedule's template or any override sends a transfer line to `accountId`. */
function hasLineInto(transaction: ScheduledTransaction, accountId: string): boolean {
  const into = (lines: { transferAccountId?: string | null; amount: number | string }[] | null | undefined) =>
    transferLinesOf(lines).some(l => l.accountId === accountId);
  return (
    (transaction.isSplit && into(transaction.splits)) ||
    [...(transaction.futureOverrides ?? []), ...(transaction.nextOverride ? [transaction.nextOverride] : [])]
      .some(o => o.isSplit === true && into(o.splits))
  );
}

/**
 * Scheduled investment transactions store `accountId` as the brokerage account
 * but the cash side flows through `investmentFundingAccountId` (typically an
 * INVESTMENT_CASH account). When the funding account is left blank, the cash
 * side falls back to the brokerage's linked cash account. Reshape the
 * scheduled transaction so the forecast treats the cash account as the
 * affected account, with the amount converted into that account's currency
 * via the recorded exchange rate.
 */
/**
 * A split-investment schedule: an ordinary split parent (`isSplit`) carrying at
 * least one embedded investment split line. Its cash impact is FX-sensitive the
 * same way a parent investment schedule is (issue #1167), but it has no single
 * settlement rate -- each investment line settles its own security's currency --
 * so the server sends one recomputed effective total (`investmentForecastAmount`)
 * rather than a rate.
 */
/**
 * Why this file still combines rate x amount itself, when the server sends one
 * effective amount (issue #1247).
 *
 * `effectiveAmount` is *defined* as what this projection computes: the backend's
 * `baseEffectiveAmount` applies the same `investmentForecastExchangeRate` to the
 * same stored scalar, and the split case reads the same
 * `investmentForecastAmount`. What the server cannot express in that one field is
 * the rest of what a cash-flow projection needs -- remapping the schedule onto
 * the settlement cash account, converting each future override, and withholding a
 * cumulative series whole when any occurrence is unknown -- so the projection
 * keeps its own pass over those fields and every *other* consumer reads
 * `effectiveAmount` instead of re-deriving them (see
 * `lib/scheduled-effective-amount.ts`). If you change how either side folds a
 * rate into an amount, change both: the two answering differently is the defect.
 */
function hasEmbeddedInvestmentSplits(transaction: ScheduledTransaction): boolean {
  return (
    transaction.isSplit === true &&
    (transaction.splits?.some(
      s => s.investmentAction != null || s.kind === 'investment',
    ) ?? false)
  );
}

/**
 * The FX rate the forecast should convert a top-level investment schedule at,
 * as `number | null` where `null` means "unknown -- withhold" (issue #1167).
 *
 * A PRESENT `investmentForecastExchangeRate` is authoritative: `1` for a proven
 * same-currency pair, a number for a resolved cross-currency pair, `null` when
 * the current backend could not resolve it.
 *
 * An ABSENT field means a backend that predates the field (a rolling deploy).
 * It is NOT evidence of a 1:1 pair, and a persisted `investmentExchangeRate` is
 * NOT evidence of the current pair -- it is a rate for whatever pair it was
 * resolved against, which the referenced security's or settlement account's
 * currency may since have changed out from under (issue #1167). So the client
 * derives the current settlement pair from data it already holds and reuses the
 * persisted scalar ONLY when its recorded provenance proves it belongs to that
 * pair:
 *   - either currency unknown -> `null` (cannot prove the pair; withhold);
 *   - same-currency pair -> `1` (a same-currency pair is always 1, no scalar);
 *   - cross-currency pair -> the persisted scalar only if it is positive AND its
 *     `investmentExchangeRate{From,To}Currency` provenance matches the derived
 *     pair; otherwise `null` (unprovenanced or stale-pair scalar is unknown,
 *     never `1` and never trusted, so the projection is withheld not fabricated).
 * The derived pair mirrors the backend's `resolveSettlementCurrencyPair`:
 * `from` is the security's currency (falling back to the brokerage's), `to` is
 * the funding-or-linked cash account's currency.
 */
function effectiveForecastRate(
  transaction: ScheduledTransaction,
  accountsById: Map<string, Account>,
  cashAccountId: string,
): number | null {
  const forecastRate = transaction.investmentForecastExchangeRate;
  if (forecastRate !== undefined) return forecastRate;

  const brokerage = accountsById.get(transaction.accountId);
  const fromCurrency =
    transaction.investmentSecurity?.currencyCode ?? brokerage?.currencyCode;
  const cash =
    accountsById.get(cashAccountId) ??
    (transaction.investmentFundingAccountId === cashAccountId
      ? transaction.investmentFundingAccount ?? undefined
      : undefined);
  const toCurrency = cash?.currencyCode;
  if (!fromCurrency || !toCurrency) return null;
  if (fromCurrency === toCurrency) return 1;

  const persisted = transaction.investmentExchangeRate;
  const provenanceMatches =
    transaction.investmentExchangeRateFromCurrency === fromCurrency &&
    transaction.investmentExchangeRateToCurrency === toCurrency;
  return persisted != null &&
    Number.isFinite(Number(persisted)) &&
    Number(persisted) > 0 &&
    provenanceMatches
    ? Number(persisted)
    : null;
}

function normalizeInvestmentForForecast(
  transaction: ScheduledTransaction,
  accountsById: Map<string, Account>,
): ScheduledTransaction {
  if (!transaction.isInvestment) {
    // Issue #1167: a split-investment schedule projects the server's effective
    // total (its base splits re-summed at current FX), never the stale stored
    // `amount`. When any investment line's current rate is unknown the server
    // sends `null`, and an older backend sends the field absent; in either case
    // the amount is left as-is because the builders detect the unknown case
    // (`hasUnknownForecastRate`, which treats null AND absent as unknown) and
    // withhold the whole series rather than projecting a stale figure.
    if (
      hasEmbeddedInvestmentSplits(transaction) &&
      transaction.investmentForecastAmount != null
    ) {
      return { ...transaction, amount: transaction.investmentForecastAmount };
    }
    return transaction;
  }
  // Which account settles is one decision, made by the server for the posting
  // and read here through the shared helper -- the projection and the dashboard
  // widget cannot charge different accounts for the same occurrence (#1247).
  const cashAccountId = occurrenceSettlementAccountId(transaction, accountsById);
  if (!cashAccountId) {
    return transaction;
  }
  // Issue #1167: the forecast converts the security-currency amount into the
  // cash account's currency with the server-resolved *forecast* rate, never the
  // persisted `investmentExchangeRate` (which may be stale for the current
  // settlement pair). The backend sends `1` for a same-currency pair, a resolved
  // rate for a cross-currency one, and `null` when the current rate is unknown;
  // when the field is absent (an older backend, mid rolling deploy) the effective
  // rate is derived and provenance-checked client-side. The effective rate is
  // stamped back onto `investmentForecastExchangeRate` so the downstream builders
  // (`hasUnknownForecastRate`) read one explicit value -- `null` means withhold,
  // a number means project -- rather than having to re-derive it.
  const rate = effectiveForecastRate(transaction, accountsById, cashAccountId);
  const remapped =
    transaction.accountId === cashAccountId
      ? transaction
      : { ...transaction, accountId: cashAccountId };
  if (rate === null) {
    // Unknown current FX: remap onto the cash account but do not convert, and
    // stamp explicit null so the builders withhold the projection for this
    // investment schedule rather than inventing or trusting a rate.
    return { ...remapped, investmentForecastExchangeRate: null };
  }
  if (!Number.isFinite(rate) || rate === 1) {
    // Same-currency (or a degenerate rate): no conversion, but the rate is
    // KNOWN, so stamp it so the projection is not withheld.
    return { ...remapped, investmentForecastExchangeRate: rate };
  }
  // Converted into the cash account's currency, at that currency's precision.
  const cashDecimals = moneyDecimalsForCurrency(
    accountsById.get(cashAccountId)?.currencyCode ??
      (transaction.investmentFundingAccountId === cashAccountId
        ? transaction.investmentFundingAccount?.currencyCode
        : undefined),
  );
  const convertOverride = <T extends { amount: number | null }>(o: T): T => ({
    ...o,
    amount: o.amount != null ? roundMoney(Number(o.amount) * rate, cashDecimals) : o.amount,
  });
  return {
    ...transaction,
    accountId: cashAccountId,
    amount: roundMoney(Number(transaction.amount) * rate, cashDecimals),
    investmentForecastExchangeRate: rate,
    futureOverrides: transaction.futureOverrides?.map(convertOverride),
    nextOverride: transaction.nextOverride
      ? convertOverride(transaction.nextOverride)
      : transaction.nextOverride,
  };
}

/**
 * An investment schedule whose current settlement FX rate could not be resolved
 * server-side (issue #1167). Its projected cash impact is unknown, so -- like a
 * missing display-currency rate -- it withholds the whole cumulative projection
 * rather than contributing a stale or 1:1 figure. The security's currency (the
 * `from` side of the unresolved pair) names it in `missingCurrencies`, falling
 * back to the settlement account's currency.
 */
function hasUnknownForecastRate(transaction: ScheduledTransaction): boolean {
  // This runs on the NORMALIZED transaction (every `generateOccurrences` caller
  // normalizes first), so an investment schedule always carries an explicit
  // `investmentForecastExchangeRate` that `normalizeInvestmentForForecast`
  // stamped: `null` when the current settlement rate is unknown -- an explicit
  // null from the backend, or an absent field whose derived pair could not be
  // proven client-side -- and a number when it is known. Read `=== null`.
  if (transaction.isInvestment) {
    return transaction.investmentForecastExchangeRate === null;
  }
  // A split-investment schedule whose effective total could not be resolved (any
  // investment line's current rate unknown) is withheld the same way (#1167).
  // Read `== null`: an absent `investmentForecastAmount` is an older backend that
  // did not compute it, and the client cannot re-derive a split's current-FX
  // total from data it holds, so an absent value is unknown -- withhold rather
  // than project the stale stored `amount`, which may be off by the FX drift
  // since it was last written (issue #1167 review).
  if (hasEmbeddedInvestmentSplits(transaction)) {
    return transaction.investmentForecastAmount == null;
  }
  return false;
}

/**
 * Whether a schedule can post at all: active, and paid from an open account. A
 * closed account posts nothing, so neither does a transfer out of it arrive. A
 * page that loads open accounts only knows a closed one by the account its
 * schedule was sent with.
 */
export function canPost(t: ScheduledTransaction, accountsById: ReadonlyMap<string, Account>): boolean {
  return t.isActive && !(accountsById.get(t.accountId) ?? t.account)?.isClosed;
}

/**
 * The scheduled transactions that can post and move `accountId`, each flagged with
 * whether this account is the *destination* of a transfer -- the stored amount
 * is the source's (negative), so the destination receives its negation.
 *
 * The single-account forecast and every line of the multi-account forecast go
 * through this, so one account's projection cannot mean two different things
 * depending on which chart drew it.
 */
function scheduledFlowsForAccount(
  transactions: ScheduledTransaction[],
  accountId: string,
  accountsById: ReadonlyMap<string, Account>,
): Array<{ transaction: ScheduledTransaction; isInbound: boolean; lineInbound: boolean }> {
  return transactions
    .filter(
      t =>
        canPost(t, accountsById) &&
        (t.accountId === accountId ||
          (isTransfer(t) && t.transferAccountId === accountId) ||
          hasLineInto(t, accountId)),
    )
    .map(transaction => ({
      transaction,
      isInbound:
        isTransfer(transaction) &&
        transaction.transferAccountId === accountId &&
        transaction.accountId !== accountId,
      // A split whose only tie to this account is a transfer line into it.
      lineInbound: transaction.accountId !== accountId && !isTransfer(transaction),
    }));
}

interface ForecastFlow {
  transaction: ScheduledTransaction;
  isInbound: boolean;
  /** Its only tie to the forecast is a split's transfer line into `intoAccountId`. */
  lineInbound: boolean;
  /** The account money arrives in, for an inbound transfer or line. */
  intoAccountId: string;
}

/**
 * The scheduled transactions that can post and move the SUM of `targetIds`. A
 * transfer between two of them is internal and moves nothing; one that crosses
 * the edge moves the whole amount, out (a card or mortgage payment, a
 * contribution) or in.
 */
function scheduledFlowsForTotal(
  transactions: ScheduledTransaction[],
  targetIds: ReadonlySet<string>,
  accountsById: ReadonlyMap<string, Account>,
): ForecastFlow[] {
  return transactions
    .filter(t => canPost(t, accountsById))
    .flatMap((transaction): ForecastFlow[] => {
      const leaves = targetIds.has(transaction.accountId);
      const into = transaction.transferAccountId ?? '';
      const outflow = { transaction, isInbound: false, lineInbound: false, intoAccountId: '' };
      if (isTransfer(transaction)) {
        if (leaves === targetIds.has(into)) return [];
        return [leaves ? outflow : { ...outflow, isInbound: true, intoAccountId: into }];
      }
      if (leaves) return [outflow];
      return [...targetIds]
        .filter(id => hasLineInto(transaction, id))
        .map(id => ({ ...outflow, lineInbound: true, intoAccountId: id }));
    });
}

/**
 * Build forecast data points for the cash flow chart, for one account or, for
 * `'all'`, for the total of every spendable account (`isSpendableAccount`): the
 * money bills are paid from, never netted against a house or a mortgage.
 *
 * futureTransactions: already-posted transactions with a date after today.
 * These are NOT included in account.currentBalance (the backend excludes
 * future-dated transactions from currentBalance).  We start from
 * currentBalance and add future transactions at their correct dates.
 *
 * A scheduled occurrence due before today that was neither posted nor skipped
 * is applied on today, the forecast's first day, and carries
 * `overdueOriginalDate` (discussion #1784). The account balance forecast
 * (`BalanceForecastService`) applies the same rule on its own first day.
 */
export function buildForecast(
  accounts: Account[],
  transactions: ScheduledTransaction[],
  period: ForecastPeriod,
  accountId: string | 'all',
  futureTransactions: FutureTransaction[] = [],
  /**
   * Cross-currency conversion into the display currency. Returns `null` when no
   * rate for the pair is known -- a forecast built by treating that as the
   * unconverted amount would project a balance in a currency it was never in.
   */
  convertAmount?: (amount: number, currencyCode: string) => number | null,
  todayYmd?: string,
  /**
   * The server's projection of each loan bill whose later occurrences credit
   * the forecast account (`loanBillIdsForForecast`). A bill missing from it
   * leaves those credits unknown, which withholds the series.
   */
  loanProjections: LoanProjections = NO_LOAN_PROJECTIONS,
): ForecastResult {
  // Remap scheduled investment transactions onto their funding cash account so
  // BUY/SELL/etc. show up in the cash flow forecast for INVESTMENT_CASH accounts.
  const accountsById = new Map(accounts.map(a => [a.id, a]));
  transactions = transactions.map(t => normalizeInvestmentForForecast(t, accountsById));

  const today = startOfUserDay(todayYmd);
  const todayKey = formatDateKey(today);

  const days = FORECAST_PERIOD_DAYS[period];
  const endDate = new Date(today);
  endDate.setDate(endDate.getDate() + days);

  const granularity = getGranularity(period);

  // Filter accounts
  const targetAccounts = accountId === 'all'
    ? accounts.filter(isSpendableAccount)
    : accounts.filter(a => a.id === accountId);

  if (targetAccounts.length === 0) {
    return { points: [], missingCurrencies: [] };
  }

  // currentBalance excludes future-dated transactions (backend filters them
  // out).  We use it directly as the starting balance, then layer future
  // transactions onto their correct dates below.
  const targetAccountIds = new Set(targetAccounts.map(a => a.id));
  const relevantFuture = futureTransactions.filter(ft =>
    targetAccountIds.has(ft.accountId) && ft.date > todayKey
  );

  // Build account currency lookup for converting transaction amounts
  const accountCurrencyMap = new Map(targetAccounts.map(a => [a.id, a.currencyCode]));
  const lineCurrency = unconvertedCurrency(targetAccounts, !!convertAmount);
  // Converted into the reporting currency at four; unconverted, at the
  // account currency's own precision (a coin wallet's eight).
  const unitDecimals = convertAmount ? REPORTING_MONEY_DECIMALS : widestMoneyDecimals(targetAccounts);
  // A forecast is a running balance: one unconvertible amount makes every
  // subsequent day wrong, so an unknown conversion is recorded once and the whole
  // series is reported as unavailable rather than silently drifting. `conv`
  // therefore contributes nothing and sets the flag.
  const missingRateCurrencies = new Set<string>();
  const unknownEstimates = new Set<string>();
  const unknownLoanCredits = new Set<string>();
  const crossCurrencyCredits = new Set<string>();
  const conv = (amount: number, acctId: string): number => {
    if (!convertAmount) return amount;
    const currency = accountCurrencyMap.get(acctId);
    // The account is a target account (transactions are filtered to those), so
    // its currency is always known. Defensive only: never add a raw foreign
    // amount to the running balance under the display currency.
    if (!currency) return 0;
    const converted = convertAmount(amount, currency);
    if (converted === null) {
      missingRateCurrencies.add(currency);
      return 0;
    }
    return roundMoney(converted, REPORTING_MONEY_DECIMALS);
  };

  const startingUnits = targetAccounts.reduce((sum, acc) => {
    if (!convertAmount) return sum + toUnits(Number(acc.currentBalance), unitDecimals);
    const converted = convertAmount(Number(acc.currentBalance), acc.currencyCode);
    if (converted === null) {
      missingRateCurrencies.add(acc.currencyCode);
      return sum;
    }
    return sum + toUnits(converted, unitDecimals);
  }, BigInt(0));

  // An inbound transfer (the money arrives in a target account) carries the
  // source's negative amount, so it is negated below.
  const relevantFlows: ForecastFlow[] = accountId === 'all'
    ? scheduledFlowsForTotal(transactions, targetAccountIds, accountsById)
    : scheduledFlowsForAccount(transactions, accountId, accountsById).map(flow => ({ ...flow, intoAccountId: accountId }));

  // Every active schedule, not only the relevant ones: a paycheque on another
  // account draws down the same deduction room.
  const occurrencesById = generateAllOccurrences(transactions, today, endDate, { carryOverdue: true });

  // Generate all occurrences and group by date
  const transactionsByDate = new Map<string, ForecastTransaction[]>();

  // Add future-dated regular transactions at their correct dates
  for (const ft of relevantFuture) {
    const existing = transactionsByDate.get(ft.date) || [];
    existing.push({
      name: ft.name,
      amount: conv(ft.amount, ft.accountId),
      scheduledTransactionId: ft.id,
    });
    transactionsByDate.set(ft.date, existing);
  }

  for (const { transaction: tx, isInbound, lineInbound, intoAccountId } of relevantFlows) {
    // An unposted occurrence due before today lands on today: the bill is
    // still owed (discussion #1784).
    const occurrences = occurrencesById.get(tx.id) ?? [];
    const txAccountId = isInbound ? intoAccountId : tx.accountId;
    for (const occ of occurrences) {
      // Split transfer lines: the target gets the negated line amount; in the
      // total, a line into another counted account is internal and cancels.
      const lines = occ.transferLines ?? [];
      // Lines and the amount they come out of are in the SOURCE's currency:
      // net them at its precision, then convert.
      const sourceDecimals = moneyDecimalsForCurrency(tx.currencyCode ?? accountCurrencyMap.get(tx.accountId));
      const lineSum = (counted: (id: string) => boolean) =>
        sumMoney(lines.filter(l => counted(l.accountId)).map(l => l.amount), sourceDecimals);
      // An occurrence whose lines do not reach this account (an override
      // restated them) touches it not at all, so it must not withhold its series.
      if (lineInbound && !lines.some(l => l.accountId === intoAccountId)) continue;
      const existing = transactionsByDate.get(occ.date) || [];
      // An investment occurrence with an unresolved current FX rate makes the
      // running balance unknown from here on (issue #1167): record the missing
      // currency and contribute nothing, which withholds the whole series below.
      // The flag is per-occurrence (F5-2): a base occurrence and an override on
      // the same schedule can differ.
      // An unknown history estimate (issue #2096) withholds the series too,
      // but is reported apart: it is not a rate the reader can add.
      // A target that only receives a stated line is not affected by the
      // source total being unknown: only its own line can be.
      const sourceUnknown = occ.unknown && !lineInbound;
      if (sourceUnknown && occ.estimated) {
        unknownEstimates.add(tx.id);
      } else if (sourceUnknown) {
        missingRateCurrencies.add(
          tx.investmentSecurity?.currencyCode ??
            accountCurrencyMap.get(txAccountId) ??
            tx.currencyCode,
        );
      }
      // A line is in the SOURCE's currency and arrives in the target's at a
      // rate fixed when it posts, which is not known here (the backend reports
      // the same case as `crossCurrencyTransfer`): withhold, never relabel it.
      const targetAccount = accountsById.get(intoAccountId);
      // So is a whole transfer's (the backend's `crossCurrencyTransfer` too).
      if (isInbound && targetAccount && tx.currencyCode && tx.currencyCode !== targetAccount.currencyCode) {
        crossCurrencyCredits.add(tx.id);
      }
      const unpriced = lineInbound && targetAccount ? unpricedLineCredit(tx, targetAccount, occ) : null;
      // A line stating what this account receives needs no rate: the figure
      // is already in the account's currency (INV-SCHEDSPLITFX-003).
      const stated =
        unpriced === 'crossCurrency' && targetAccount ? statedLineCredit(tx, targetAccount, lines) : null;
      if (unpriced === 'crossCurrency' && stated === null) crossCurrencyCredits.add(tx.id);
      // A later occurrence's credit to a loan is the principal the server
      // projects for it (INV-LOAN-009), never the template's line.
      const loan =
        unpriced === 'loan' && targetAccount
          ? loanLineCredit(tx, targetAccount.id, occ.slotDate ?? '', occ.ownLines === true, loanProjections)
          : null;
      // Paid off before this slot: the occurrence never posts.
      if (loan?.kind === 'settled') continue;
      if (loan?.kind === 'unknown') unknownLoanCredits.add(tx.id);
      const signed = lineInbound
        ? (loan?.kind === 'priced' ? loan.credit : (stated ?? -lineSum(id => id === intoAccountId)))
        : accountId === 'all' && lines.length > 0
          ? sumMoney([occ.amount, -lineSum(id => targetAccountIds.has(id))], sourceDecimals)
          : isInbound
            ? -occ.amount
            : occ.amount;
      existing.push({
        name: tx.name,
        amount: sourceUnknown
          ? 0
          : conv(signed, lineInbound ? intoAccountId : txAccountId),
        scheduledTransactionId: tx.id,
        ...(occ.overdueOriginalDate !== undefined && {
          overdueOriginalDate: occ.overdueOriginalDate,
        }),
        ...(occ.estimated && { estimated: true as const }),
      });
      transactionsByDate.set(occ.date, existing);
    }
  }

  // Build data points
  const dataPoints: ForecastDataPoint[] = [];
  let currentUnits = startingUnits;
  let lastAddedTime: number | null = null;

  // Iterate through each day in the forecast period
  for (let dayOffset = 0; dayOffset <= days; dayOffset++) {
    const currentDate = new Date(today.getTime());
    currentDate.setDate(today.getDate() + dayOffset);
    const currentTime = currentDate.getTime();

    const dateKey = formatDateKey(currentDate);
    const dayTransactions = transactionsByDate.get(dateKey) || [];

    // Apply transactions for this day
    for (const tx of dayTransactions) {
      currentUnits += toUnits(tx.amount, unitDecimals);
    }

    // Check if we should add a data point (based on granularity)
    const daysSinceLastPoint = lastAddedTime === null
      ? granularity
      : Math.floor((currentTime - lastAddedTime) / (1000 * 60 * 60 * 24));
    const shouldAddPoint = daysSinceLastPoint >= granularity;

    // Always add a point if there are transactions on this day, or if it's the last day
    const isLastDay = dayOffset === days;

    if (shouldAddPoint || dayTransactions.length > 0 || isLastDay) {
      dataPoints.push({
        date: dateKey,
        balance: unitsToPlaces(currentUnits, unitDecimals, lineCurrency),
        transactions: dayTransactions,
      });
      lastAddedTime = currentTime;
    }
  }

  // A running balance cannot be partially right: report the whole series as
  // unavailable when any leg of it needed a rate we do not have, or an
  // estimate nobody can work out yet.
  if (missingRateCurrencies.size > 0 || unknownEstimates.size > 0 || unknownLoanCredits.size > 0 || crossCurrencyCredits.size > 0) {
    return {
      points: [],
      missingCurrencies: [...missingRateCurrencies],
      unknownEstimates: [...unknownEstimates],
      ...(unknownLoanCredits.size > 0 && { unknownLoanCredits: [...unknownLoanCredits] }),
      ...(crossCurrencyCredits.size > 0 && { crossCurrencyCredits: [...crossCurrencyCredits] }),
    };
  }
  return { points: dataPoints, missingCurrencies: [], unknownEstimates: [] };
}

/**
 * Build one forecast line per selected account, plus the "Total of Accounts"
 * line that is their sum.
 *
 * Each line uses the same rules as the single-account forecast
 * (`scheduledFlowsForAccount`): the account's own schedules, plus transfers
 * where it is the destination. So a transfer between two selected accounts
 * moves both lines and nets to zero in the total -- which is what a total of
 * those accounts means -- while a transfer out to an account that is not
 * selected leaves the total, as it should.
 *
 * Every line shares one y-axis, so every line is in one currency: each
 * account's balances and amounts are converted into the display currency
 * through `convertAmount`. As in `buildForecast`, a projected balance is
 * cumulative, so one missing rate withholds the whole result rather than
 * drawing a plausible line.
 *
 * `accountIds` order is preserved: it is the order the legend reads and the
 * order colours are assigned in, and the caller -- not this function -- knows
 * how its account picker sorts.
 */
export function buildMultiAccountForecast(
  accounts: Account[],
  transactions: ScheduledTransaction[],
  period: ForecastPeriod,
  accountIds: string[],
  futureTransactions: FutureTransaction[] = [],
  convertAmount?: (amount: number, currencyCode: string) => number | null,
  todayYmd?: string,
  /** See `buildForecast`. */
  loanProjections: LoanProjections = NO_LOAN_PROJECTIONS,
): MultiAccountForecastResult {
  const accountsById = new Map(accounts.map(a => [a.id, a]));
  const normalized = transactions.map(t => normalizeInvestmentForForecast(t, accountsById));

  const today = startOfUserDay(todayYmd);
  const todayKey = formatDateKey(today);

  const days = FORECAST_PERIOD_DAYS[period];
  const endDate = new Date(today);
  endDate.setDate(endDate.getDate() + days);
  const granularity = getGranularity(period);

  const targetAccounts = [...new Set(accountIds)]
    .map(id => accountsById.get(id))
    .filter((a): a is Account => a !== undefined);

  if (targetAccounts.length === 0) {
    return { points: [], series: [], missingCurrencies: [] };
  }

  // An unknown rate contributes nothing and sets the flag; the whole result is
  // withheld below rather than reported as a shorter, wrong series.
  const missingRateCurrencies = new Set<string>();
  const unknownEstimates = new Set<string>();
  const unknownLoanCredits = new Set<string>();
  const crossCurrencyCredits = new Set<string>();
  const conv = (amount: number, currencyCode: string): number => {
    if (!convertAmount) return amount;
    const converted = convertAmount(amount, currencyCode);
    if (converted === null) {
      missingRateCurrencies.add(currencyCode);
      return 0;
    }
    return roundMoney(converted, REPORTING_MONEY_DECIMALS);
  };
  // Each line's precision: the reporting currency's four when converted, else
  // its account currency's own (a coin wallet's eight).
  const lineDecimals = (account: Account): number =>
    convertAmount ? REPORTING_MONEY_DECIMALS : moneyDecimalsForCurrency(account.currencyCode);
  const totalDecimals = convertAmount ? REPORTING_MONEY_DECIMALS : widestMoneyDecimals(targetAccounts);

  // Integer units of each line's precision, like the running balance below.
  const startingBalances = new Map<string, bigint>();
  const flowsByAccount = new Map<string, Map<string, ForecastTransaction[]>>();

  // Across every schedule, so bills on different accounts share one room.
  const occurrencesById = generateAllOccurrences(normalized, today, endDate, { carryOverdue: true });

  for (const account of targetAccounts) {
    startingBalances.set(
      account.id,
      toUnits(conv(Number(account.currentBalance), account.currencyCode), lineDecimals(account)),
    );

    const byDate = new Map<string, ForecastTransaction[]>();
    const add = (date: string, entry: ForecastTransaction) => {
      byDate.set(date, [...(byDate.get(date) ?? []), entry]);
    };

    // currentBalance excludes future-dated posted transactions, so they are
    // layered onto their own dates -- same as the single-account forecast.
    for (const ft of futureTransactions) {
      if (ft.accountId !== account.id || ft.date <= todayKey) continue;
      add(ft.date, {
        name: ft.name,
        amount: conv(ft.amount, account.currencyCode),
        scheduledTransactionId: ft.id,
        accountId: account.id,
      });
    }

    for (const { transaction, isInbound, lineInbound } of scheduledFlowsForAccount(normalized, account.id, accountsById)) {
      for (const occ of occurrencesById.get(transaction.id) ?? []) {
        const lineTotal = lineInbound
          ? sumMoney(
              (occ.transferLines ?? []).filter(l => l.accountId === account.id).map(l => l.amount),
              moneyDecimalsForCurrency(transaction.currencyCode ?? account.currencyCode),
            )
          : 0;
        // Lines that do not reach this account (an override restated them) leave it alone.
        if (lineInbound && !(occ.transferLines ?? []).some(l => l.accountId === account.id)) continue;
        const unpriced = lineInbound ? unpricedLineCredit(transaction, account, occ) : null;
        if (isInbound && transaction.currencyCode && transaction.currencyCode !== account.currencyCode) {
          crossCurrencyCredits.add(transaction.id);
        }
        const stated =
          unpriced === 'crossCurrency'
            ? statedLineCredit(transaction, account, occ.transferLines ?? [])
            : null;
        if (unpriced === 'crossCurrency' && stated === null) crossCurrencyCredits.add(transaction.id);
        const loan =
          unpriced === 'loan'
            ? loanLineCredit(transaction, account.id, occ.slotDate ?? '', occ.ownLines === true, loanProjections)
            : null;
        if (loan?.kind === 'settled') continue;
        if (loan?.kind === 'unknown') unknownLoanCredits.add(transaction.id);
        // Unresolved current FX for an investment occurrence withholds the whole
        // result (issue #1167), the same as a missing display-currency rate. The
        // flag is per-occurrence (F5-2).
        // A target that only receives a stated line is not affected by the
        // source total being unknown.
        const sourceUnknown = occ.unknown && !lineInbound;
        if (sourceUnknown && occ.estimated) {
          unknownEstimates.add(transaction.id);
        } else if (sourceUnknown) {
          missingRateCurrencies.add(
            transaction.investmentSecurity?.currencyCode ?? account.currencyCode,
          );
        }
        add(occ.date, {
          name: transaction.name,
          amount: sourceUnknown
            ? 0
            : conv(
                lineInbound
                  ? (loan?.kind === 'priced' ? loan.credit : (stated ?? -lineTotal))
                  : isInbound
                    ? -occ.amount
                    : occ.amount,
                account.currencyCode,
              ),
          scheduledTransactionId: transaction.id,
          accountId: account.id,
          ...(occ.overdueOriginalDate !== undefined && {
            overdueOriginalDate: occ.overdueOriginalDate,
          }),
          ...(occ.estimated && { estimated: true as const }),
        });
      }
    }

    flowsByAccount.set(account.id, byDate);
  }

  const running = new Map<string, bigint>(startingBalances);
  const points: MultiAccountForecastPoint[] = [];
  let lastAddedTime: number | null = null;

  for (let dayOffset = 0; dayOffset <= days; dayOffset++) {
    const currentDate = new Date(today.getTime());
    currentDate.setDate(today.getDate() + dayOffset);
    const currentTime = currentDate.getTime();
    const dateKey = formatDateKey(currentDate);

    const dayTransactions: ForecastTransaction[] = [];
    for (const account of targetAccounts) {
      const dayFlows = flowsByAccount.get(account.id)?.get(dateKey);
      if (!dayFlows) continue;
      const decimals = lineDecimals(account);
      running.set(
        account.id,
        dayFlows.reduce(
          (sum, tx) => sum + toUnits(tx.amount, decimals),
          running.get(account.id) ?? BigInt(0),
        ),
      );
      dayTransactions.push(...dayFlows);
    }

    const daysSinceLastPoint = lastAddedTime === null
      ? granularity
      : Math.floor((currentTime - lastAddedTime) / (1000 * 60 * 60 * 24));
    const shouldAddPoint = daysSinceLastPoint >= granularity;
    const isLastDay = dayOffset === days;

    if (shouldAddPoint || dayTransactions.length > 0 || isLastDay) {
      // Integer units: the total is summed from the same rounded per-account
      // figures the lines are drawn from, so the total on screen is exactly the
      // total of the lines on screen.
      const balances: Record<string, number> = {};
      for (const account of targetAccounts) {
        balances[account.id] = unitsToPlaces(
          running.get(account.id) ?? BigInt(0),
          lineDecimals(account),
          convertAmount ? undefined : account.currencyCode,
        );
      }
      points.push({
        date: dateKey,
        balance: sumMoney(Object.values(balances), totalDecimals),
        balances,
        transactions: dayTransactions,
      });
      lastAddedTime = currentTime;
    }
  }

  if (missingRateCurrencies.size > 0 || unknownEstimates.size > 0 || unknownLoanCredits.size > 0 || crossCurrencyCredits.size > 0) {
    return {
      points: [],
      series: [],
      missingCurrencies: [...missingRateCurrencies],
      unknownEstimates: [...unknownEstimates],
      ...(unknownLoanCredits.size > 0 && { unknownLoanCredits: [...unknownLoanCredits] }),
      ...(crossCurrencyCredits.size > 0 && { crossCurrencyCredits: [...crossCurrencyCredits] }),
    };
  }

  return {
    points,
    series: targetAccounts.map(a => ({ accountId: a.id, name: a.name })),
    missingCurrencies: [],
    unknownEstimates: [],
  };
}

/**
 * Compute the projected balance for a single account at a specific date.
 *
 * Starts from account.currentBalance (which excludes future-dated posted
 * transactions), then layers on future transactions and scheduled transaction
 * occurrences up to and including targetDate.
 *
 * @param excludeScheduledId - Omit this scheduled transaction (e.g. the one
 *   being posted) so the caller can add the user-edited amount separately.
 *
 * Occurrences already overdue are not carried onto today here, unlike the
 * cash-flow forecasts: discussion #1784 agreed the rule for those two surfaces,
 * and this figure is the posting dialog's "balance before".
 */
export function getProjectedBalanceAtDate(
  account: Account,
  targetDate: string,
  scheduledTransactions: ScheduledTransaction[],
  futureTransactions: FutureTransaction[] = [],
  excludeScheduledId?: string,
  allAccounts?: Account[],
  todayYmd?: string,
): number | null {
  const accountsById = new Map<string, Account>();
  accountsById.set(account.id, account);
  if (allAccounts) {
    for (const a of allAccounts) accountsById.set(a.id, a);
  }
  scheduledTransactions = scheduledTransactions.map(t =>
    normalizeInvestmentForForecast(t, accountsById),
  );

  const today = startOfUserDay(todayYmd);
  const todayKey = formatDateKey(today);

  const endDate = parseLocalDate(targetDate);
  endDate.setHours(0, 0, 0, 0);

  const decimals = moneyDecimalsForCurrency(account.currencyCode);
  let units = toUnits(Number(account.currentBalance), decimals);

  // Add future-dated posted transactions for this account up to targetDate
  for (const ft of futureTransactions) {
    if (ft.accountId === account.id && ft.date > todayKey && ft.date <= targetDate) {
      units += toUnits(ft.amount, decimals);
    }
  }

  // Include scheduled transactions for this account + inbound transfers
  const relevant = scheduledTransactions.filter(t => {
    if (!canPost(t, accountsById)) return false;
    if (excludeScheduledId && t.id === excludeScheduledId) return false;
    if (t.accountId === account.id) return true;
    // Inbound transfer: this account is the destination
    if (isTransfer(t) && t.transferAccountId === account.id && t.accountId !== account.id) return true;
    // A split with a transfer line into this account
    return hasLineInto(t, account.id);
  });

  const inboundTransferIds = new Set(
    relevant.filter(t => isTransfer(t) && t.transferAccountId === account.id && t.accountId !== account.id).map(t => t.id)
  );

  // The excluded schedule is the one being posted: it neither counts here nor
  // spends room the others would have had.
  const occurrencesById = generateAllOccurrences(
    scheduledTransactions.filter(t => !excludeScheduledId || t.id !== excludeScheduledId),
    today,
    endDate,
  );
  for (const tx of relevant) {
    const occurrences = occurrencesById.get(tx.id) ?? [];
    const isInbound = inboundTransferIds.has(tx.id);
    const lineInbound = tx.accountId !== account.id && !isInbound;
    for (const occ of occurrences) {
      // What a transfer from another currency brings is fixed when it posts:
      // unknown, as in `buildForecast`, never the source's figure relabelled.
      if (isInbound && tx.currencyCode && tx.currencyCode !== account.currencyCode) return null;
      if (lineInbound) {
        const lines = (occ.transferLines ?? []).filter(l => l.accountId === account.id);
        if (lines.length === 0) continue;
        // Arrives at a rate fixed when it posts: unknown, as in `buildForecast`,
        // unless every line states what arrives.
        const unpriced = unpricedLineCredit(tx, account, occ);
        const stated = unpriced === 'crossCurrency' ? statedLineCredit(tx, account, lines) : null;
        if (stated !== null) {
          units += toUnits(stated, decimals);
          continue;
        }
        if (unpriced !== null) return null;
        units += toUnits(-sumMoney(lines.map(l => l.amount), decimals), decimals);
        continue;
      }
      // An investment occurrence whose current FX rate is unknown (issue #1167)
      // makes the balance at/after its date unknowable, exactly as it withholds
      // the whole series in `buildForecast`. Return null rather than folding a
      // stale/raw security-currency amount (or 0) into a projected balance the
      // user approves a posting against.
      if (occ.unknown) return null;
      units += toUnits(isInbound ? -occ.amount : occ.amount, decimals);
    }
  }

  return unitsToPlaces(units, decimals, account.currencyCode);
}

/**
 * How many overdue occurrences a forecast point carries (discussion #1784), so
 * the tooltip can say why the first day drops. Counted per occurrence -- a
 * schedule three months behind is three payments -- and once per occurrence: a
 * transfer between two charted accounts puts one entry on each line, and it is
 * still one bill.
 */
export function countOverdueOccurrences(transactions: ForecastTransaction[]): number {
  const keys = new Set<string>();
  for (const tx of transactions) {
    if (tx.overdueOriginalDate !== undefined) {
      keys.add(`${tx.scheduledTransactionId}|${tx.overdueOriginalDate}`);
    }
  }
  return keys.size;
}

/** The net of what a forecast point applies that day, in `10^-decimals` units. */
function netUnits(transactions: ForecastTransaction[], decimals: number): bigint {
  return transactions.reduce((sum, tx) => sum + toUnits(tx.amount, decimals), BigInt(0));
}

/**
 * Get summary statistics from forecast data
 */
export function getForecastSummary(dataPoints: ForecastDataPoint[], currencyCode?: string) {
  if (dataPoints.length === 0) {
    return {
      startingBalance: 0,
      endingBalance: 0,
      minBalance: 0,
      maxBalance: 0,
      goesNegative: false,
    };
  }

  const balances = dataPoints.map(d => d.balance);
  // "Starting" is where the forecast starts from, before anything it applies on
  // its first day: what is due today and what is overdue (discussion #1784) are
  // a projection, and the figure has to match the balance the account shows.
  const decimals = moneyDecimalsForCurrency(currencyCode);
  const startingBalance = unitsToPlaces(
    toUnits(balances[0], decimals) - netUnits(dataPoints[0].transactions, decimals),
    decimals,
    currencyCode,
  );
  const endingBalance = balances[balances.length - 1];
  // The period opens on Starting, so nothing it holds is lower than its lowest.
  const minBalance = Math.min(startingBalance, ...balances);
  const maxBalance = Math.max(startingBalance, ...balances);

  return {
    startingBalance,
    endingBalance,
    minBalance,
    maxBalance,
    goesNegative: minBalance < 0,
  };
}
