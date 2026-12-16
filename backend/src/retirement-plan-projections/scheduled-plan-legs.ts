import type { FrequencyType } from "../common/recurrence";
import type { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import type { ResolvedScheduledOccurrence } from "../scheduled-transactions/scheduled-occurrence.service";

/**
 * What a scheduled occurrence would post into a retirement plan's accounts
 * (docs/specs/retirement-accounts.md section 16): pure, no database. The rows a
 * posted occurrence creates are read by the plan's own candidate read
 * (`retirement-plan-rows.ts`); this names the same rows before they exist, so
 * the plan's kinds can match them by the same rule.
 */

/** One of a plan's account rows: the account is in the plan from `validFrom` through `validTo`. */
export interface PlanAccountRange {
  accountId: string;
  validFrom: string | null;
  validTo: string | null;
}

/**
 * True when `accountId` is in the plan on `date`. Compared case-blind: an
 * override's split lines keep the case the request sent their ids in.
 */
export function inPlanOn(
  accounts: readonly PlanAccountRange[],
  accountId: string,
  date: string,
): boolean {
  const id = accountId.toLowerCase();
  return accounts.some(
    (a) =>
      a.accountId.toLowerCase() === id &&
      (a.validFrom === null || a.validFrom <= date) &&
      (a.validTo === null || a.validTo >= date),
  );
}

/**
 * One row an occurrence would post in a plan account: the same facts a kind
 * matches a posted row on (`KindMatchFacts`), and the amount it would carry.
 */
export interface ScheduledPlanLeg {
  scheduledTransactionId: string;
  /** The date the occurrence falls on, which the posted row carries. */
  dueDate: string;
  /** The plan account the row lands in. */
  planAccountId: string;
  /** Signed, in `currencyCode`; `null` when the occurrence's amount is unknown. */
  amount: number | null;
  currencyCode: string;
  categoryId: string | null;
  payeeId: string | null;
  /** The incoming leg of a transfer from outside the plan. */
  transferIn: boolean;
  /**
   * The schedule's own amount times this is the leg's amount, when the leg is
   * the schedule's whole amount (a plain transfer or deposit); `null` for a
   * split's transfer line, which one figure on the schedule cannot set.
   */
  scheduleSign: 1 | -1 | null;
  /**
   * The occurrence posts the schedule's own amount: no override states one
   * and it is not priced from the payment history. A new amount on the
   * schedule moves exactly these.
   */
  followsBase: boolean;
}

/** A schedule with at least one leg in the plan, as the plan page names it. */
export interface ScheduledPlanSchedule {
  scheduledTransactionId: string;
  name: string;
  payeeName: string | null;
  accountId: string;
  transferAccountId: string | null;
  frequency: FrequencyType;
  /**
   * The schedule's amount is one figure a new amount replaces: not a split,
   * no foreign-currency entry, not an estimate from the payment history.
   */
  amountEditable: boolean;
}

/** The facts of a schedule the plan page shows beside its projection. */
export function planScheduleOf(
  row: ScheduledTransaction,
): ScheduledPlanSchedule {
  return {
    scheduledTransactionId: row.id,
    name: row.name,
    payeeName: row.payee?.name ?? row.payeeName ?? null,
    accountId: row.accountId,
    transferAccountId: row.transferAccountId ?? null,
    frequency: row.frequency,
    amountEditable:
      !row.isSplit &&
      !row.isInvestment &&
      !row.amountIsEstimated &&
      (row.originalCurrencyCode ?? null) === null,
  };
}

/**
 * The rows `occurrence` would post in the plan's accounts on its due date.
 *
 * - A plain transfer with exactly one side in the plan: that side's leg, the
 *   negated amount when the plan account is the one receiving.
 * - A schedule booked on a plan account with no transfer: its amount.
 * - A split booked outside the plan: each transfer line into a plan account,
 *   at the amount the line states it credits that account when it states one.
 *
 * Nothing for an investment schedule (its cash is not a contribution, as the
 * ledger read excludes it), for a transfer between two accounts of the plan
 * (its legs cancel), or for a split booked on a plan account itself, which
 * this cut does not project (section 16).
 */
export function occurrencePlanLegs(
  occurrence: ResolvedScheduledOccurrence,
  accounts: readonly PlanAccountRange[],
  /** Overrides that state their own amount or their own split lines. */
  amountOverrideIds: ReadonlySet<string>,
): ScheduledPlanLeg[] {
  const row = occurrence.schedule;
  if (row.isInvestment) return [];
  const date = occurrence.dueDate;
  const inPlan = (accountId: string) => inPlanOn(accounts, accountId, date);
  const followsBase =
    !occurrence.estimated &&
    (occurrence.overrideId === null ||
      !amountOverrideIds.has(occurrence.overrideId));
  const common = {
    scheduledTransactionId: occurrence.scheduledTransactionId,
    dueDate: date,
    payeeId: row.payeeId ?? null,
    followsBase,
  };
  const sourceInPlan = inPlan(row.accountId);

  if (row.isSplit || occurrence.transferLines.length > 0) {
    if (sourceInPlan) return [];
    return occurrence.transferLines
      .filter((line) => inPlan(line.transferAccountId))
      .map((line): ScheduledPlanLeg => {
        const arriving = -line.amount;
        const stated =
          line.receivedAmount !== undefined &&
          line.receivedAmount !== null &&
          !!line.receivedCurrencyCode;
        return {
          ...common,
          planAccountId: line.transferAccountId,
          amount: occurrence.transferLinesUnknown
            ? null
            : stated
              ? Math.sign(arriving) * Math.abs(line.receivedAmount!)
              : arriving,
          currencyCode: stated
            ? line.receivedCurrencyCode!
            : occurrence.currencyCode,
          categoryId: line.categoryId ?? null,
          transferIn: arriving > 0,
          scheduleSign: null,
        };
      });
  }

  if (row.transferAccountId) {
    const targetInPlan = inPlan(row.transferAccountId);
    if (sourceInPlan === targetInPlan) return [];
    // The direction from the occurrence, never the stored amount: an override
    // can price one occurrence the other way (INV-OCCURRENCE-003).
    const direction = occurrence.directionAmount ?? 0;
    if (targetInPlan) {
      return [
        {
          ...common,
          planAccountId: row.transferAccountId,
          amount: occurrence.amount === null ? null : -occurrence.amount,
          currencyCode: occurrence.currencyCode,
          categoryId: occurrence.categoryId,
          transferIn: direction < 0,
          scheduleSign: -1,
        },
      ];
    }
    return [
      {
        ...common,
        planAccountId: row.accountId,
        amount: occurrence.amount,
        currencyCode: occurrence.currencyCode,
        categoryId: occurrence.categoryId,
        transferIn: direction > 0,
        scheduleSign: 1,
      },
    ];
  }

  if (!sourceInPlan) return [];
  return [
    {
      ...common,
      planAccountId: row.accountId,
      amount: occurrence.amount,
      currencyCode: occurrence.currencyCode,
      categoryId: occurrence.categoryId,
      transferIn: false,
      scheduleSign: 1,
    },
  ];
}
