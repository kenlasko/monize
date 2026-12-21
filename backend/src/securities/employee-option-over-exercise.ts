import { BadRequestException } from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import { roundToDecimals } from "../common/round.util";
import { tr } from "../i18n/translate";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import { OPTION_EVENT_ACTIONS } from "./investment-replay.util";
import {
  EmployeeOptionRow,
  OverExercise,
} from "./employee-option-summary.util";
import { formatUnits } from "./option-expiration-write";

/**
 * "Never more exercised than vested" (`docs/specs/stock-options.md` section
 * 8, INV-OPTION-005): the one judgement every writer of an employee option
 * grant's rows applies, the employee exercise included
 * (`employee-option-write.ts`). A write is refused only when it makes an
 * over-exercise worse than it was before the write.
 */

/** The security type a grant's rows live on. */
export const EMPLOYEE_OPTION_TYPE = "EMPLOYEE_OPTION";

/** The grant's rows in one account, as effects (VOID rows are skipped by the fold). */
export async function grantRows(
  manager: EntityManager,
  userId: string,
  securityId: string,
  accountId: string,
): Promise<InvestmentTransaction[]> {
  // includes VOID: records read, each with its status; the fold skips a VOID
  // row.
  return manager.getRepository(InvestmentTransaction).find({
    where: {
      userId,
      securityId,
      accountId,
      action: In([...OPTION_EVENT_ACTIONS]),
    },
    select: ["id", "action", "transactionDate", "quantity", "status"],
  });
}

/** Below this many options a count is a float residue, not an option. */
const COUNT_EPSILON = 1e-8;

interface GrantDay {
  readonly date: string;
  readonly vested: number;
  readonly exercised: number;
  readonly exercises: boolean;
}

/**
 * The running vested and exercised counts at the end of each day of a grant's
 * history, up to the expiry, read as `firstOverExercise` reads them: VOID rows
 * and expiry rows are not counted.
 */
function grantDays(
  rows: readonly EmployeeOptionRow[],
  expirationDate: string | null,
): GrantDay[] {
  const live = rows
    .filter(
      (row) =>
        row.status !== "VOID" &&
        (expirationDate === null || row.transactionDate <= expirationDate),
    )
    .slice()
    .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
  const days: GrantDay[] = [];
  let vested = 0;
  let exercised = 0;
  for (const row of live) {
    const units = Math.abs(Number(row.quantity)) || 0;
    const exercise = row.action === InvestmentAction.OPTION_EXERCISE;
    if (row.action === InvestmentAction.OPTION_VEST) vested += units;
    if (exercise) exercised += units;
    const last = days[days.length - 1];
    const day = {
      date: row.transactionDate,
      vested,
      exercised,
      exercises:
        exercise || (last?.date === row.transactionDate && last.exercises),
    };
    if (last?.date === row.transactionDate) days[days.length - 1] = day;
    else days.push(day);
  }
  return days;
}

/** Options exercised beyond those vested by the end of `date`, never below 0. */
function excessOn(days: readonly GrantDay[], date: string): number {
  let excess = 0;
  for (const day of days) {
    if (day.date > date) break;
    excess = Math.max(0, day.exercised - day.vested);
  }
  return excess;
}

/**
 * The first exercise day on which `after` exercises more options than had
 * vested AND more beyond them than `before` did by the end of that same day,
 * or `null` (`docs/specs/stock-options.md` section 8, INV-OPTION-005). A
 * write is refused only when it makes an over-exercise worse: a grant a file
 * import recorded as already over-exercised can still have a row's
 * description edited, a row voided or a partial vest added, while a further
 * exercise, a vest removed from under one, or an exercise moved earlier is
 * refused. With no `before`, any over-exercise is worse.
 */
export function firstDeepenedOverExercise(
  before: readonly EmployeeOptionRow[] | null,
  after: readonly EmployeeOptionRow[],
  expirationDate: string | null,
): OverExercise | null {
  const beforeDays = before ? grantDays(before, expirationDate) : [];
  for (const day of grantDays(after, expirationDate)) {
    const excess = day.exercised - day.vested;
    if (
      day.exercises &&
      excess > COUNT_EPSILON &&
      excess > excessOn(beforeDays, day.date) + COUNT_EPSILON
    ) {
      return {
        date: day.date,
        vested: roundToDecimals(day.vested, 8),
        exercised: roundToDecimals(day.exercised, 8),
      };
    }
  }
  return null;
}

/** Refuse a write that makes a grant's over-exercise worse. */
export async function refuseDeepenedOverExercise(
  manager: EntityManager,
  userId: string,
  symbol: string,
  expirationDate: string | null,
  before: readonly EmployeeOptionRow[] | null,
  after: readonly EmployeeOptionRow[],
): Promise<void> {
  const over = firstDeepenedOverExercise(before, after, expirationDate);
  if (!over) return;
  const exercised = await formatUnits(manager, userId, over.exercised);
  const vested = await formatUnits(manager, userId, over.vested);
  throw new BadRequestException(
    tr(
      "errors.securities.employeeOptionOverExercised",
      `By ${over.date}, ${exercised} options of ${symbol} would be exercised in this account, but only ${vested} had vested.`,
      { date: over.date, exercised, vested, symbol },
    ),
  );
}

/** A grant position a write may touch: the security and the account. */
export interface GrantScope {
  readonly securityId: string | null | undefined;
  readonly accountId: string | null | undefined;
}

/** `verify` refuses, after the write, a grant the write left worse off. */
export interface GrantExerciseGuard {
  verify(): Promise<void>;
}

/**
 * Begin the "never more exercised than vested" check of a write (spec 8,
 * INV-OPTION-005): read, before the mutation, the rows of every employee
 * option grant among `scopes`; `verify` reads them again after it and
 * refuses when the write made an over-exercise worse
 * (`firstDeepenedOverExercise`). Every writer of a grant's rows goes through
 * this one guard (create, update, remove, updateStatus, and the undo and redo
 * of an investment entry), so no two paths judge a history differently. The
 * caller runs `verify` inside the same transaction, which the refusal rolls
 * back (as the bond write guard does). A pair that is not an employee option
 * is no grant and passes. A file import records history as the file has it
 * and takes no such check.
 */
export async function beginGrantExerciseGuard(
  manager: EntityManager,
  userId: string,
  scopes: Iterable<GrantScope>,
): Promise<GrantExerciseGuard> {
  const tracked = new Map<
    string,
    {
      securityId: string;
      accountId: string;
      symbol: string;
      expirationDate: string | null;
      before: InvestmentTransaction[];
    }
  >();
  for (const { securityId, accountId } of scopes) {
    const key = `${accountId}:${securityId}`;
    if (!securityId || !accountId || tracked.has(key)) continue;
    const grant = await manager.getRepository(Security).findOne({
      where: { id: securityId, userId },
      select: ["id", "symbol", "securityType", "expirationDate"],
    });
    if (grant?.securityType !== EMPLOYEE_OPTION_TYPE) continue;
    tracked.set(key, {
      securityId,
      accountId,
      symbol: grant.symbol,
      expirationDate: grant.expirationDate,
      before: await grantRows(manager, userId, securityId, accountId),
    });
  }
  return {
    async verify() {
      for (const scope of tracked.values()) {
        await refuseDeepenedOverExercise(
          manager,
          userId,
          scope.symbol,
          scope.expirationDate,
          scope.before,
          await grantRows(manager, userId, scope.securityId, scope.accountId),
        );
      }
    },
  };
}
