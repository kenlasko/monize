import { computeStatementCycle } from "../accounts/statement-cycle.util";
import { addDaysYMD, daysBetweenYMD } from "../common/date-utils";
import type { FrequencyType } from "../common/recurrence";
import { roundMoney } from "../common/round.util";

/**
 * The balance floor of an estimated scheduled transfer (issue #2164,
 * docs/specs/scheduled-amount-estimate.md section 10). Pure: the destination's
 * ledger figures arrive already read, so every rule here is testable without
 * a database.
 *
 * The transfer's history estimate is the baseline of each occurrence. What the
 * destination is owed raises it, never lowers it:
 *
 *  - STATEMENT mode, a monthly transfer into a credit card whose statement
 *    settlement and due days are both set. The occurrence paying the statement
 *    that last closed is raised to what that statement still owes; the one
 *    paying the open cycle is raised to what the card owes beyond it plus the
 *    baseline's share of the days the cycle still has to run (a run-rate: a
 *    large charge early in the cycle does not stand in for the rest of the
 *    month's spending). Later occurrences stay at the baseline. A statement
 *    reconciled on its settlement date is closed from that moment, and holds
 *    the reconciled rows only: a charge entered afterwards is the open
 *    cycle's, whatever its date.
 *  - BALANCE mode, any other transfer. The next occurrence is raised to what
 *    the destination owes today; later occurrences stay at the baseline. A
 *    destination holding money (an asset with a positive balance) owes nothing,
 *    so it never raises anything.
 *  - NONE for a loan or a mortgage: a payment into one is an installment, and
 *    its whole debt is not the next bill.
 */

/**
 * The destinations whose debt is paid off in installments: raising a payment
 * to the debt would ask for the whole principal.
 */
const INSTALLMENT_DEBT_TYPES: ReadonlySet<string> = new Set([
  "LOAN",
  "MORTGAGE",
]);

/** What the floor needs to know about the transfer's destination account. */
export interface TransferDestinationFacts {
  accountType: string;
  statementSettlementDay: number | null;
  statementDueDay: number | null;
}

/** How one schedule's occurrences are raised, decided before the ledger read. */
export type TransferFloorPlan =
  | {
      mode: "statement";
      /** The newest settlement date strictly before today: the closed statement. */
      lastSettlement: string;
      /** The first settlement date on or after today: the open cycle's close. */
      openSettlement: string;
      /** The settlement after the open one. */
      followingSettlement: string;
      /**
       * The share of the open cycle (`lastSettlement`, `openSettlement`]
       * still ahead of today, from 1 on the day the statement closed to 0 on
       * the day the cycle closes.
       */
      openCycleRemaining: number;
    }
  | { mode: "balance" }
  | { mode: "none" };

/**
 * The destination's ledger, signed as stored (a card in debt is negative), in
 * the destination's currency.
 */
export interface TransferDestinationLedger {
  /** The balance as of today: every movement dated on or before today. */
  balanceToday: number;
  /**
   * The balance the closed statement settled at (statement mode), or `null`
   * when the plan does not read one: the reconciled rows when the statement
   * was reconciled on `lastSettlement`, every row dated on or before it
   * otherwise.
   */
  balanceAtLastSettlement: number | null;
  /**
   * The sum of the credits (payments, refunds) the closed statement does not
   * hold, a later date than today's included, >= 0; 0 when the plan reads
   * none. Those dated after `lastSettlement`, or, when the statement was
   * reconciled, those not reconciled on it.
   */
  creditsSinceLastSettlement: number;
  /**
   * The sum of the credits dated after today, >= 0: a payment posted early
   * carries its due date, and has settled what it pays although today's
   * balance does not hold it yet.
   */
  creditsAfterToday: number;
}

/**
 * One raise: an occurrence due after `after` (exclusive) and on or before
 * `through` is raised to `owed`, when `owed` is more than its baseline.
 */
export interface EstimateBalanceFloor {
  after: string;
  through: string;
  /** What the destination is owed for these occurrences, >= 0, in the schedule's currency. */
  owed: number;
  /**
   * Set on the open cycle's floor: the share of the cycle still to run. The
   * occurrence is priced at `owed` plus this share of its baseline, the
   * spending the history expects over the days left. Absent: `owed` alone.
   */
  cycleRemaining?: number;
}

/** Whether `destination` is a credit card with both statement days set. */
export function hasStatementCycle(
  destination: TransferDestinationFacts,
): destination is TransferDestinationFacts & {
  statementSettlementDay: number;
} {
  return (
    destination.accountType === "CREDIT_CARD" &&
    destination.statementSettlementDay !== null &&
    destination.statementDueDay !== null
  );
}

/**
 * The settlement dates around `today` for a card settling on `settlementDay`.
 * The settlement day is the last day of its cycle, so a cycle closing today is
 * still open: its rows are dated on or before today. Unless
 * `statementClosedToday`: the person has reconciled the statement settling
 * today, so it is the closed one and the next cycle is open.
 */
export function settlementDatesAround(
  settlementDay: number,
  today: string,
  statementClosedToday = false,
): {
  lastSettlement: string;
  openSettlement: string;
  followingSettlement: string;
} {
  const around = computeStatementCycle(settlementDay, null, today);
  const current =
    statementClosedToday && around.nextSettlementDate === today
      ? computeStatementCycle(settlementDay, null, addDaysYMD(today, 1))
      : around;
  const following = computeStatementCycle(
    settlementDay,
    null,
    addDaysYMD(current.nextSettlementDate, 1),
  );
  return {
    lastSettlement: current.lastSettlementDate,
    openSettlement: current.nextSettlementDate,
    followingSettlement: following.nextSettlementDate,
  };
}

/**
 * Statement mode for a monthly transfer into a credit card with both statement
 * days; none for a loan or a mortgage; balance mode otherwise. A schedule
 * paying more often than monthly has more than one occurrence per cycle, and
 * raising each of them to the same statement would ask for it twice, so it
 * raises only its next occurrence.
 */
export function transferFloorPlan(
  destination: TransferDestinationFacts | null,
  frequency: FrequencyType,
  today: string,
  statementClosedToday = false,
): TransferFloorPlan {
  if (destination && INSTALLMENT_DEBT_TYPES.has(destination.accountType)) {
    return { mode: "none" };
  }
  if (
    destination &&
    hasStatementCycle(destination) &&
    frequency === "MONTHLY"
  ) {
    const dates = settlementDatesAround(
      destination.statementSettlementDay,
      today,
      statementClosedToday,
    );
    const cycleDays = daysBetweenYMD(
      dates.lastSettlement,
      dates.openSettlement,
    );
    const daysLeft = daysBetweenYMD(today, dates.openSettlement);
    return {
      mode: "statement",
      ...dates,
      openCycleRemaining:
        cycleDays > 0 ? Math.min(1, Math.max(0, daysLeft / cycleDays)) : 0,
    };
  }
  return { mode: "balance" };
}

/**
 * The floors of one schedule, in the destination's currency.
 *
 * "Owed" counts every credit already entered, a future-dated one included:
 * a payment posted ahead of its date has paid what it pays.
 *
 * Statement mode, with S the closed statement's settlement date:
 *  - an occurrence due after S through the open settlement pays the closed
 *    statement: what it still owes, the debt at S less the credits since;
 *  - an occurrence due in the cycle after pays the open cycle: what is owed
 *    less what the closed statement still owes, plus the baseline's share of
 *    the days the cycle has left (`cycleRemaining`, `applyBalanceFloor`).
 *
 * Balance mode: the next occurrence, the one due on `nextOccurrenceDueDate`
 * (where an override moved it, if one did), is raised to what is owed.
 *
 * @param decimals the destination currency's money precision.
 */
export function transferBalanceFloors(
  plan: TransferFloorPlan,
  ledger: TransferDestinationLedger,
  nextOccurrenceDueDate: string,
  decimals: number,
): EstimateBalanceFloor[] {
  if (plan.mode === "none") return [];
  const owedToday = Math.max(
    0,
    roundMoney(-ledger.balanceToday - ledger.creditsAfterToday, decimals),
  );
  if (plan.mode === "balance" || ledger.balanceAtLastSettlement === null) {
    return [
      {
        after: addDaysYMD(nextOccurrenceDueDate, -1),
        through: nextOccurrenceDueDate,
        owed: owedToday,
      },
    ];
  }
  const statementOwed = Math.max(
    0,
    roundMoney(
      -ledger.balanceAtLastSettlement - ledger.creditsSinceLastSettlement,
      decimals,
    ),
  );
  return [
    {
      after: plan.lastSettlement,
      through: plan.openSettlement,
      owed: statementOwed,
    },
    {
      after: plan.openSettlement,
      through: plan.followingSettlement,
      owed: Math.max(0, roundMoney(owedToday - statementOwed, decimals)),
      cycleRemaining: plan.openCycleRemaining,
    },
  ];
}

/** The floor an occurrence due on `dueDate` is raised by, if any. */
export function floorFor(
  floors: readonly EstimateBalanceFloor[],
  dueDate: string,
): EstimateBalanceFloor | null {
  return floors.find((f) => dueDate > f.after && dueDate <= f.through) ?? null;
}

/**
 * `amount` (an estimate, signed) raised to what `floor` asks for when that is
 * more, keeping the estimate's sign, rounded to `decimals` (the entry places
 * every estimate is rounded to). The floor asks for its debt; the open
 * cycle's also for `cycleRemaining` of the estimate itself, the spending
 * still expected before the cycle closes, so on the day a statement closes it
 * is the new charges plus a whole baseline and on the day the cycle closes it
 * is the debt alone. `raised` says whether the floor's figure is the answer,
 * `projected` whether that figure holds expected spending.
 */
export function applyBalanceFloor(
  amount: number,
  floor: EstimateBalanceFloor | null,
  decimals: number,
): { amount: number; raised: boolean; projected: boolean } {
  if (!floor) return { amount, raised: false, projected: false };
  const baseline = Math.abs(amount);
  const expected = baseline * (floor.cycleRemaining ?? 0);
  const target = roundMoney(floor.owed + expected, decimals);
  if (target <= baseline) return { amount, raised: false, projected: false };
  return {
    amount: amount > 0 ? target : -target,
    raised: true,
    projected: expected > 0,
  };
}
