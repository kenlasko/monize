import { EntityManager, In } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { todayYMD } from "../common/date-utils";
import { ensureYMD } from "../common/recurrence";
import { MONEY_SCALE, sumMoney } from "../common/round.util";
import {
  expandOccurrenceSlots,
  overdueCarryFrom,
} from "../common/scheduled-occurrences";
import { PayrollDeductionRule } from "../payroll-deductions/entities/payroll-deduction-rule.entity";
import {
  ProjectedPaycheque,
  paychequeKey,
  projectPayrollDeductions,
} from "../payroll-deductions/payroll-deduction-projection";
import { loadScheduledPayrollDeductions } from "../payroll-deductions/payroll-deduction-read-model";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";

/** The part of a resolved occurrence a payroll deduction moves. */
interface PayrollPricedOccurrence {
  scheduledTransactionId: string;
  originalDate: string;
  dueDate: string;
  amount: number | null;
  directionAmount: number | null;
}

/** An override that restates the split's lines, rather than inheriting them. */
export function hasOwnLines(
  override: ScheduledTransactionOverride | null | undefined,
): boolean {
  return override?.isSplit === true && !!override.splits?.length;
}

/** What a paycheque pays is the override's own statement, not the template's. */
function statesAmount(override: ScheduledTransactionOverride | null): boolean {
  return (
    (override?.amount !== null && override?.amount !== undefined) ||
    hasOwnLines(override)
  );
}

/**
 * There is no deduction line to post: the payment is held back at 0, or it
 * posts the bill's own amount as one plain row this once.
 */
function deductsNothing(
  bill: ScheduledTransaction,
  override: ScheduledTransactionOverride | null,
): boolean {
  if (!override || (override.isSplit ?? bill.isSplit)) return false;
  return override.amount === null || override.amount === undefined
    ? !!bill.isSplit
    : Number(override.amount) === 0;
}

/** The posting leaves a split with an investment line as it is. */
function hasInvestmentLine(
  bill: ScheduledTransaction,
  override: ScheduledTransactionOverride | null,
): boolean {
  return hasOwnLines(override)
    ? override!.splits!.some((line) => !!line.investment)
    : (bill.splits ?? []).some((line) => !!line.investmentAction);
}

/** The occurrence's transfer lines that carry one of the ruled categories. */
function categoryTransfers(
  bill: ScheduledTransaction,
  override: ScheduledTransactionOverride | null,
  categoryIds: ReadonlySet<string>,
): { categoryId: string; accountId: string; amount: number }[] {
  const lines = hasOwnLines(override)
    ? override!.splits!
    : override?.isSplit === false || !bill.isSplit
      ? []
      : (bill.splits ?? []);
  return lines.flatMap((line) =>
    line.transferAccountId &&
    line.categoryId &&
    categoryIds.has(line.categoryId)
      ? [
          {
            categoryId: line.categoryId,
            // An override's JSON keeps whatever case the request used.
            accountId: line.transferAccountId.toLowerCase(),
            amount: Number(line.amount),
          },
        ]
      : [],
  );
}

/**
 * Each paycheque at what its deduction rules leave of it (INV-PAYROLL-003): the
 * template, less what its lines deduct today, plus what will be deducted on its
 * date. So a paycheque rises once a yearly maximum is reached, and one whose
 * line was zeroed at this year's maximum falls at the reset.
 *
 * The room is one per category across every bill, whatever account each pays
 * into, so the other bills on a category and the occurrences the caller did not
 * ask for are walked here too: the answer never depends on what was asked.
 */
export async function withPayrollDeductions<T extends PayrollPricedOccurrence>(
  m: EntityManager,
  userId: string,
  occurrences: readonly T[],
): Promise<T[]> {
  const asked = new Set(occurrences.map((o) => o.scheduledTransactionId));
  if (asked.size === 0) return [...occurrences];
  const rules = await m.getRepository(PayrollDeductionRule).find({
    select: { id: true, scheduledTransactionId: true, categoryId: true },
    where: { userId },
  });
  const categoryIds = new Set(
    rules
      .filter((rule) => asked.has(rule.scheduledTransactionId))
      .map((rule) => rule.categoryId),
  );
  if (categoryIds.size === 0) return [...occurrences];
  const billIds = [
    ...new Set(
      rules
        .filter((rule) => categoryIds.has(rule.categoryId))
        .map((rule) => rule.scheduledTransactionId),
    ),
  ];
  const bills = await m.getRepository(ScheduledTransaction).find({
    where: { id: In(billIds), userId, isActive: true },
    relations: ["splits"],
  });

  const today = todayYMD();
  const deductions = await loadScheduledPayrollDeductions(
    m,
    userId,
    bills,
    today,
  );
  const overrides = await m.getRepository(ScheduledTransactionOverride).find({
    where: { scheduledTransactionId: In(bills.map((bill) => bill.id)) },
  });
  const through = occurrences
    .filter((o) => deductions.has(o.scheduledTransactionId))
    .reduce((last, o) => (o.dueDate > last ? o.dueDate : last), today);

  const slots = bills.flatMap((bill) =>
    expandOccurrenceSlots(
      bill,
      overrides.filter((o) => o.scheduledTransactionId === bill.id),
      // An older one is read as forgotten, as every projection reads it.
      { from: overdueCarryFrom(today), through },
    ).map((slot) => ({
      bill,
      slot,
      transfers: categoryTransfers(bill, slot.override, categoryIds),
    })),
  );
  const currencyOf = await accountCurrencies(
    m,
    slots.flatMap(({ transfers }) => transfers.map((t) => t.accountId)),
  );
  const paycheques = slots.map(
    ({ bill, slot, transfers }): ProjectedPaycheque => ({
      billId: bill.id,
      originalDate: slot.originalDate,
      dueDate: slot.dueDate,
      // An estimate is what past paycheques paid, their deductions taken.
      stated: bill.amountIsEstimated || statesAmount(slot.override),
      deductsNothing: deductsNothing(bill, slot.override),
      uncapped: hasInvestmentLine(bill, slot.override),
      foreignTransfers: transfers.filter(({ accountId }) => {
        const currency = currencyOf.get(accountId);
        return currency !== undefined && currency !== bill.currencyCode;
      }),
    }),
  );

  const changes = projectPayrollDeductions(
    bills.map((bill) => ({
      id: bill.id,
      lines: bill.splits ?? [],
      rules: deductions.get(bill.id) ?? [],
    })),
    paycheques,
  );
  return occurrences.map((occurrence) => {
    const change = changes.get(
      paychequeKey(occurrence.scheduledTransactionId, occurrence.originalDate),
    );
    // An unknown amount stays unknown whatever is deducted from it.
    if (change === undefined || occurrence.amount === null) return occurrence;
    const amount = sumMoney([occurrence.amount, change], MONEY_SCALE);
    return { ...occurrence, amount, directionAmount: amount };
  });
}

/** A bill as the schedule list resolves it, with its next occurrence's override. */
interface ListedBill {
  id: string;
  nextDueDate: string | Date;
  effectiveAmount: number | null;
  effectiveDirectionAmount: number | null;
  payrollDeductions: readonly unknown[];
  nextOverride?: {
    overrideDate: string | Date;
    effectiveAmount: number | null;
    effectiveDirectionAmount: number | null;
  } | null;
}

/**
 * The list's bills with what the next paycheque of each ruled one pays.
 * `effectiveAmount` stays the template's: the browser's forecast applies the
 * deductions to it itself, so stating them there would take them twice.
 */
export async function withNextPaychequeAmounts<T extends ListedBill>(
  m: EntityManager,
  userId: string,
  rows: readonly T[],
): Promise<(T & { nextOccurrenceAmount?: number | null })[]> {
  const next = rows
    .filter((row) => row.payrollDeductions.length > 0)
    .map((row) => {
      const priced = row.nextOverride ?? row;
      const slot = ensureYMD(row.nextDueDate);
      return {
        scheduledTransactionId: row.id,
        originalDate: slot,
        dueDate: row.nextOverride
          ? ensureYMD(row.nextOverride.overrideDate)
          : slot,
        amount: priced.effectiveAmount,
        directionAmount: priced.effectiveDirectionAmount,
      };
    });
  if (next.length === 0) return [...rows];
  const amounts = new Map(
    (await withPayrollDeductions(m, userId, next)).map((o) => [
      o.scheduledTransactionId,
      o.amount,
    ]),
  );
  return rows.map((row) =>
    amounts.has(row.id)
      ? { ...row, nextOccurrenceAmount: amounts.get(row.id) }
      : row,
  );
}

async function accountCurrencies(
  m: EntityManager,
  accountIds: readonly string[],
): Promise<Map<string, string>> {
  if (accountIds.length === 0) return new Map();
  const accounts = await m.getRepository(Account).find({
    select: { id: true, currencyCode: true },
    where: { id: In([...new Set(accountIds)]) },
  });
  return new Map(accounts.map((a) => [a.id.toLowerCase(), a.currencyCode]));
}
