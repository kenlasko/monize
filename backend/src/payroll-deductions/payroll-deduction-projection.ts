import {
  FIAT_MONEY_DECIMALS,
  roundMoney,
  sumMoney,
} from "../common/round.util";
import {
  PayrollDeductionFigures,
  TemplateDeductionLine,
  capDeductionLines,
} from "./payroll-deduction-cap";
import { anniversaryInYear } from "./payroll-deduction-period";

/**
 * What each coming paycheque deducts under the yearly maximums
 * (docs/specs/payroll-deductions.md decision 7, INV-PAYROLL-003), for every
 * server surface that reads a scheduled occurrence. The browser draws the
 * cash-flow forecast with the same walk (`spendPayrollDeductions` in
 * `frontend/src/lib/forecast.ts`): a change to one is a change to both.
 */

/** One rule of a bill, with its figures as of today. */
export type ProjectedRule = Pick<
  PayrollDeductionFigures,
  | "yearlyMaximum"
  | "paidToDate"
  | "currencyCode"
  | "expectedPerPaycheque"
  | "expectedSource"
  | "periodStart"
  | "nextResetOn"
  | "nextPeriod"
> & { categoryId: string; resetDate: string };

/** A template line, with the id that breaks a tie between two open lines. */
export type ProjectedLine = TemplateDeductionLine & { id?: string };

/** An active bill with at least one rule. */
export interface ProjectedBill {
  id: string;
  lines: readonly ProjectedLine[];
  rules: readonly ProjectedRule[];
}

/** One occurrence of a bill, on the day it falls. */
export interface ProjectedPaycheque {
  billId: string;
  /** The recurrence slot, the occurrence's identity. */
  originalDate: string;
  dueDate: string;
  /**
   * An override states what it pays, or the bill's payment history does: it is
   * projected as stated, and still spends.
   */
  stated: boolean;
  /** Held back at 0, or posting no lines this once: nothing is deducted. */
  deductsNothing: boolean;
  /** Has an investment line: the posting caps none of its deductions. */
  uncapped: boolean;
  /**
   * Its transfer lines to an account in another currency, which the
   * year-to-date counts (decision 6) and no maximum caps.
   */
  foreignTransfers: readonly { categoryId: string; amount: number }[];
}

/** The room every bill naming one category in one currency shares. */
interface DeductionPool {
  nextMaximum: number;
  maximum: number;
  /** The maximum less what was collected, unclamped: below 0 when over-collected. */
  uncollected: number;
  periodStart: string;
  nextResetOn: string;
  resetDate: string;
}

interface SpendableRule {
  key: string;
  categoryId: string;
  expected: number;
  nextExpected: number;
  fromLines: boolean;
  nextResetOn: string;
  lines: readonly { id?: string; amount: number }[];
  pool: DeductionPool;
}

export function paychequeKey(billId: string, originalDate: string): string {
  return `${billId}|${originalDate}`;
}

/** Code-unit order, the same in every locale and in the browser. */
const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const positive = (value: number | null): number =>
  value !== null && value > 0 ? value : 0;

/**
 * The rules a projection can spend: those the bill's own lines supply, and
 * those with a positive expected figure in this period or the next. A rule
 * with neither leaves the bill as it is stored.
 */
function spendableRules(bill: ProjectedBill): SpendableRule[] {
  return bill.rules
    .filter(
      (rule) =>
        rule.expectedSource === "line" ||
        positive(rule.expectedPerPaycheque) > 0 ||
        positive(rule.nextPeriod.expectedPerPaycheque) > 0,
    )
    .map((rule) => {
      const lines = bill.lines
        .filter(
          (line) =>
            line.categoryId === rule.categoryId &&
            !line.transferAccountId &&
            !line.investmentAction,
        )
        .map((line) => ({ id: line.id, amount: Number(line.amount) }));
      const expected = positive(rule.expectedPerPaycheque);
      return {
        key: `${rule.categoryId}|${rule.currencyCode}`,
        categoryId: rule.categoryId,
        expected,
        nextExpected: rule.nextPeriod.expectedPerPaycheque ?? expected,
        fromLines: rule.expectedSource === "line",
        nextResetOn: rule.nextResetOn,
        // No line on the bill: it deducts nothing today.
        lines: lines.length > 0 ? lines : [{ amount: 0 }],
        pool: {
          nextMaximum: rule.nextPeriod.yearlyMaximum,
          maximum: rule.yearlyMaximum,
          uncollected: roundMoney(rule.yearlyMaximum - rule.paidToDate),
          periodStart: rule.periodStart,
          nextResetOn: rule.nextResetOn,
          resetDate: rule.resetDate,
        },
      };
    });
}

/**
 * One room per category and currency. Where two bills' rules differ, the lower
 * maximum, the lower room and the earlier reset bind, as the posting's cap does.
 */
function poolRules(
  rules: readonly SpendableRule[],
): Map<string, DeductionPool> {
  const pools = new Map<string, DeductionPool>();
  for (const { key, pool: own } of rules) {
    const pool = pools.get(key);
    if (!pool) {
      pools.set(key, own);
      continue;
    }
    const reset = own.nextResetOn < pool.nextResetOn ? own : pool;
    pools.set(key, {
      nextMaximum: Math.min(pool.nextMaximum, own.nextMaximum),
      maximum: Math.min(pool.maximum, own.maximum),
      uncollected: Math.min(pool.uncollected, own.uncollected),
      periodStart:
        own.periodStart < pool.periodStart ? own.periodStart : pool.periodStart,
      nextResetOn: reset.nextResetOn,
      resetDate: reset.resetDate,
    });
  }
  return pools;
}

/**
 * The first reset after `date`. Worked out from the date itself, never stepped
 * to year by year: a date is the user's to type, and years are compared as text,
 * where 10000 comes before 9999 and a walk to it would never end.
 */
function resetAfter(resetDate: string, date: string): string {
  const year = Number(date.split("-")[0]);
  const sameYear = anniversaryInYear(resetDate, year);
  return sameYear > date ? sameYear : anniversaryInYear(resetDate, year + 1);
}

/** The pool as it stands on `date`: full again once a reset has passed. */
function poolOn(pool: DeductionPool, date: string): DeductionPool {
  if (date < pool.nextResetOn) return pool;
  return {
    ...pool,
    maximum: pool.nextMaximum,
    uncollected: pool.nextMaximum,
    nextResetOn: resetAfter(pool.resetDate, date),
  };
}

/**
 * What the category's lines come to with `room` left: the bill's own, or the
 * entered figure on its one open line (the lowest id, since a split stores no
 * order). With only a refund on the bill the figure is deducted beside it.
 */
function deductedLines(
  rule: SpendableRule,
  expected: number,
  room: number,
  uncapped: boolean,
): number[] {
  const amounts = rule.lines.map((line) => line.amount);
  if (rule.fromLines) {
    return uncapped ? amounts : capDeductionLines(amounts, room);
  }
  const [open] = rule.lines
    .filter((line) => line.amount <= 0)
    .sort((a, b) => compareText(a.id ?? "", b.id ?? ""));
  if (!open) return [...amounts, ...capDeductionLines([-expected], room)];
  return capDeductionLines(
    rule.lines.map((line) => (line === open ? -expected : line.amount)),
    room,
  );
}

/**
 * By how much each paycheque differs from its bill's template, keyed by
 * `paychequeKey`; one that does not differ is absent. `paycheques` holds every
 * occurrence of every bill sharing a category, so that each finds the room the
 * ones before it left; it is spent in date order, and in bill id order on one day.
 */
export function projectPayrollDeductions(
  bills: readonly ProjectedBill[],
  paycheques: readonly ProjectedPaycheque[],
): Map<string, number> {
  const changes = new Map<string, number>();
  const rulesByBill = new Map(
    bills.map((bill) => [bill.id, spendableRules(bill)]),
  );
  const pools = poolRules([...rulesByBill.values()].flat());
  if (pools.size === 0) return changes;

  const walk = paycheques
    .filter((paycheque) => !paycheque.deductsNothing)
    .sort(
      (a, b) =>
        compareText(a.dueDate, b.dueDate) || compareText(a.billId, b.billId),
    );
  for (const paycheque of walk) {
    const parts: number[] = [];
    for (const rule of rulesByBill.get(paycheque.billId) ?? []) {
      const pool = pools.get(rule.key)!;
      // A closed period's paycheque: its ledger is written.
      if (paycheque.dueDate < pool.periodStart) continue;
      const current = poolOn(pool, paycheque.dueDate);
      const room = Math.min(current.maximum, Math.max(0, current.uncollected));
      const lines = deductedLines(
        rule,
        paycheque.dueDate >= rule.nextResetOn
          ? rule.nextExpected
          : rule.expected,
        room,
        paycheque.uncapped,
      );
      const transfers = paycheque.foreignTransfers
        .filter((line) => line.categoryId === rule.categoryId)
        .map((line) => line.amount);
      pools.set(rule.key, {
        ...current,
        uncollected: sumMoney(
          [current.uncollected, ...lines, ...transfers],
          FIAT_MONEY_DECIMALS,
        ),
      });
      parts.push(...lines, ...rule.lines.map((line) => -line.amount));
    }
    const change = sumMoney(parts, FIAT_MONEY_DECIMALS);
    if (paycheque.stated || change === 0) continue;
    changes.set(paychequeKey(paycheque.billId, paycheque.originalDate), change);
  }
  return changes;
}
