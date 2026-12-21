import { BadRequestException } from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import { roundToDecimals } from "../common/round.util";
import { tr } from "../i18n/translate";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import { OPTION_EVENT_ACTIONS } from "./investment-replay.util";
import { foldEmployeeOption } from "./employee-option-summary.util";
import { formatUnits } from "./option-expiration-write";

/**
 * The write rules of an employee option (`docs/specs/stock-options.md`
 * sections 6.2, 6.3 and 8, SO-4): the refusal of the four `OPTION_*` actions
 * on any security but an `EMPLOYEE_OPTION`, the resolution and refusals of an
 * employee exercise, and the group of rows one exercise writes. Every check
 * here reads only, inside the caller's transaction, before its first write.
 */

/** The security type a grant's rows live on. */
export const EMPLOYEE_OPTION_TYPE = "EMPLOYEE_OPTION";

const OPTION_EVENTS: ReadonlySet<InvestmentAction | string> = new Set(
  OPTION_EVENT_ACTIONS,
);

/** Whether `action` is one of the four employee option events. */
export function isOptionEventAction(
  action: InvestmentAction | string | null | undefined,
): boolean {
  return !!action && OPTION_EVENTS.has(action);
}

/**
 * Refuse an `OPTION_GRANT`, `OPTION_VEST`, `OPTION_EXERCISE` or
 * `OPTION_EXPIRE` on a security that is not an `EMPLOYEE_OPTION` of the
 * caller's (spec 6.2). Every entry point that writes an investment row
 * (form, bulk, the AI assistant, MCP) goes through
 * `InvestmentTransactionsService.create` / `update`, which call this inside
 * the write's transaction; a split and a schedule refuse the four actions
 * outright (`EMBEDDED_INVESTMENT_SPLIT_ACTIONS`, `UNSCHEDULABLE_ACTIONS`).
 */
export async function assertOptionEventSecurity(
  manager: EntityManager,
  userId: string,
  action: InvestmentAction | string | null | undefined,
  securityId: string | null | undefined,
): Promise<void> {
  if (!isOptionEventAction(action)) return;
  const security = securityId
    ? await manager.getRepository(Security).findOne({
        where: { id: securityId, userId },
        select: ["id", "securityType"],
      })
    : null;
  if (security?.securityType === EMPLOYEE_OPTION_TYPE) return;
  throw new BadRequestException(
    tr(
      "errors.securities.optionEventNeedsEmployeeOption",
      "A grant, vest, employee exercise or employee expiry can only be recorded on a security of type Employee Stock Option. Set the security's type, or record the grant from Employee options.",
    ),
  );
}

/** The three ways a plan exercises (spec section 3, decision 6). */
export type EmployeeExerciseForm = "HOLD" | "SAME_DAY_SALE" | "SELL_TO_COVER";

export interface EmployeeExerciseRequest {
  readonly securityId: string;
  readonly accountId: string;
  readonly transactionDate: string;
  readonly quantity: number;
  readonly form: EmployeeExerciseForm;
  readonly marketPrice: number;
  readonly settlementAccountId?: string | null;
  readonly fundingAccountId?: string | null;
  readonly commission?: number | null;
  readonly salePrice?: number | null;
  readonly sharesSold?: number | null;
  readonly withholdingAmount?: number | null;
  readonly withholdingCategoryId?: string | null;
}

/** What the rows of one employee exercise store, resolved from the grant. */
export interface EmployeeExercisePlan {
  readonly grantSecurityId: string;
  readonly symbol: string;
  readonly underlyingSecurityId: string;
  readonly strike: number;
  readonly taxKind: "NSO" | "ISO";
  readonly quantity: number;
  readonly settlementAccountId: string;
  readonly commission: number;
  /** The BUY's `basis_adjustment`: the spread for an NSO, 0 for an ISO. */
  readonly basisAdjustment: number;
  /** The SELL of a same-day sale or sell to cover, or null for a hold. */
  readonly sale: { readonly quantity: number; readonly price: number } | null;
  /** The withholding of a sell to cover, or null. */
  readonly withholding: {
    readonly amount: number;
    readonly categoryId: string;
  } | null;
}

/** `basis_adjustment`'s decimals, `NUMERIC(24, 8)`. */
const ADJUSTMENT_DECIMALS = 8;

/**
 * The BUY's `basis_adjustment` (spec 6.3): an NSO's shares take the market
 * price, so the spread `quantity x (market - strike)` joins the strike's cost;
 * an ISO's take the strike, so it stores 0. Pure.
 */
export function employeeExerciseAdjustment(
  taxKind: "NSO" | "ISO",
  quantity: number,
  marketPrice: number,
  strike: number,
): number {
  if (taxKind === "ISO") return 0;
  return roundToDecimals(
    quantity * (marketPrice - strike),
    ADJUSTMENT_DECIMALS,
  );
}

/**
 * The shares a sell to cover sells when the request names none: enough to pay
 * the strike, the fees and the withholding at the sale price. Pure.
 */
export function defaultSharesSold(input: {
  strike: number;
  quantity: number;
  commission: number;
  withholding: number;
  salePrice: number;
}): number {
  const owed =
    input.strike * input.quantity + input.commission + input.withholding;
  // A cost that is an exact multiple of the price is not one share more.
  return Math.ceil(roundToDecimals(owed / input.salePrice, 8));
}

function refuse(key: string, fallback: string, args?: Record<string, unknown>) {
  return new BadRequestException(tr(key, fallback, args));
}

/** The account is the caller's and can hold a position. */
export async function assertEmployeeOptionAccount(
  manager: EntityManager,
  userId: string,
  accountId: string,
): Promise<void> {
  const account = await manager.getRepository(Account).findOne({
    where: { id: accountId, userId },
    select: ["id", "accountType", "accountSubType"],
  });
  if (
    !account ||
    account.accountType !== AccountType.INVESTMENT ||
    (account.accountSubType &&
      account.accountSubType !== AccountSubType.INVESTMENT_BROKERAGE)
  ) {
    throw refuse(
      "errors.securities.employeeOptionAccountCannotHold",
      "Employee options and the shares they buy live in one of your investment accounts that holds securities. Choose a brokerage or investment account.",
    );
  }
}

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

/**
 * Refuse the exercise or return what its rows store. Reads only; the caller
 * runs it inside its transaction after the holdings lock, before any write.
 */
export async function resolveEmployeeExercise(
  manager: EntityManager,
  userId: string,
  request: EmployeeExerciseRequest,
): Promise<EmployeeExercisePlan> {
  const grant = await manager.getRepository(Security).findOne({
    where: { id: request.securityId, userId },
  });
  if (!grant || grant.securityType !== EMPLOYEE_OPTION_TYPE) {
    throw refuse(
      "errors.securities.employeeExerciseNeedsGrant",
      "Only a security of type Employee Stock Option can be exercised here. Record the grant from Employee options first.",
    );
  }
  const symbol = grant.symbol;
  const strike =
    grant.strikePrice === null || grant.strikePrice === undefined
      ? null
      : Number(grant.strikePrice);
  const underlying = grant.underlyingSecurityId
    ? await manager.getRepository(Security).findOne({
        where: { id: grant.underlyingSecurityId, userId },
        select: ["id", "securityType"],
      })
    : null;
  if (
    !underlying ||
    underlying.securityType === "OPTION" ||
    underlying.securityType === EMPLOYEE_OPTION_TYPE ||
    strike === null ||
    !Number.isFinite(strike) ||
    strike <= 0
  ) {
    throw refuse(
      "errors.securities.employeeExerciseNeedsTerms",
      `Link the company stock and set the strike of ${symbol} before exercising it.`,
      { symbol },
    );
  }
  if (
    grant.expirationDate !== null &&
    request.transactionDate > grant.expirationDate
  ) {
    throw refuse(
      "errors.securities.employeeExerciseAfterExpiry",
      `${symbol} expired on ${grant.expirationDate}, so it cannot be exercised on ${request.transactionDate}.`,
      {
        symbol,
        expirationDate: grant.expirationDate,
        transactionDate: request.transactionDate,
      },
    );
  }

  const settlementAccountId = request.settlementAccountId || request.accountId;
  for (const accountId of new Set([request.accountId, settlementAccountId])) {
    await assertEmployeeOptionAccount(manager, userId, accountId);
  }

  const fold = foldEmployeeOption(
    await grantRows(manager, userId, grant.id, request.accountId),
    {
      strikePrice: strike,
      expirationDate: grant.expirationDate,
      hasUnderlying: true,
    },
    request.transactionDate,
    null,
  );
  if (request.quantity > fold.vestedOutstanding + 1e-8) {
    const available = await formatUnits(
      manager,
      userId,
      fold.vestedOutstanding,
    );
    throw refuse(
      "errors.securities.employeeExerciseExceedsVested",
      `Only ${available} vested options of ${symbol} are outstanding in this account on ${request.transactionDate}.`,
      {
        quantity: available,
        symbol,
        transactionDate: request.transactionDate,
      },
    );
  }

  const commission = Number(request.commission ?? 0) || 0;
  const withholdingAmount = Number(request.withholdingAmount ?? 0) || 0;
  const salePrice = Number(request.salePrice ?? request.marketPrice);
  if (request.form !== "SELL_TO_COVER") {
    if (request.sharesSold !== undefined && request.sharesSold !== null) {
      throw refuse(
        "errors.securities.employeeExerciseSharesSoldOnlyToCover",
        "Only a sell to cover names the shares it sells.",
      );
    }
    if (withholdingAmount !== 0 || request.withholdingCategoryId) {
      throw refuse(
        "errors.securities.employeeExerciseWithholdingOnlyToCover",
        "Only a sell to cover records a withholding.",
      );
    }
  }
  if (request.form === "HOLD" && request.salePrice != null) {
    throw refuse(
      "errors.securities.employeeExerciseSalePriceNotHold",
      "An exercise and hold sells nothing, so it takes no sale price.",
    );
  }

  let sale: EmployeeExercisePlan["sale"] = null;
  let withholding: EmployeeExercisePlan["withholding"] = null;
  if (request.form === "SAME_DAY_SALE") {
    sale = { quantity: request.quantity, price: salePrice };
  } else if (request.form === "SELL_TO_COVER") {
    if (withholdingAmount > 0) {
      if (!request.withholdingCategoryId) {
        throw refuse(
          "errors.securities.employeeExerciseWithholdingNeedsCategory",
          "Choose the Expense category the withholding is recorded under.",
        );
      }
      withholding = {
        amount: withholdingAmount,
        categoryId: request.withholdingCategoryId,
      };
    } else if (request.withholdingCategoryId) {
      throw refuse(
        "errors.securities.employeeExerciseCategoryWithoutWithholding",
        "A withholding category needs a withholding amount above zero.",
      );
    }
    const sharesSold =
      request.sharesSold ??
      defaultSharesSold({
        strike,
        quantity: request.quantity,
        commission,
        withholding: withholdingAmount,
        salePrice,
      });
    if (sharesSold > request.quantity + 1e-8) {
      const formatted = await formatUnits(manager, userId, request.quantity);
      throw refuse(
        "errors.securities.employeeExerciseSharesSoldExceed",
        `A sell to cover sells at most the ${formatted} shares the exercise buys. Lower the shares sold, or exercise more options.`,
        { quantity: formatted },
      );
    }
    if (!(sharesSold > 0)) {
      throw refuse(
        "errors.securities.employeeExerciseSharesSoldRequired",
        "A sell to cover sells at least one share.",
      );
    }
    sale = { quantity: sharesSold, price: salePrice };
  }

  const taxKind = grant.optionTaxKind === "ISO" ? "ISO" : "NSO";
  return {
    grantSecurityId: grant.id,
    symbol,
    underlyingSecurityId: underlying.id,
    strike,
    taxKind,
    quantity: request.quantity,
    settlementAccountId,
    commission,
    basisAdjustment: employeeExerciseAdjustment(
      taxKind,
      request.quantity,
      request.marketPrice,
      strike,
    ),
    sale,
    withholding,
  };
}

/** The legs an employee exercise writes beside its `OPTION_EXERCISE` row. */
const EMPLOYEE_EXERCISE_LEG_ACTIONS: ReadonlySet<InvestmentAction | string> =
  new Set([
    InvestmentAction.BUY,
    InvestmentAction.SELL,
    InvestmentAction.MISC_EXPENSE,
  ]);

/**
 * The rows of the employee exercise `row` belongs to: its `OPTION_EXERCISE`
 * row first, then every leg linked to it (the BUY, a SELL, a MISC_EXPENSE),
 * or `null` when `row` is no part of one. A record-only `OPTION_EXERCISE`
 * (imported, or written through the generic create) has no legs and is no
 * group. Reads VOID rows too: what a row is does not depend on its status.
 */
export async function findEmployeeExerciseGroup(
  manager: EntityManager,
  userId: string,
  row: {
    readonly id: string;
    readonly action: InvestmentAction | string;
    readonly linkedTransactionId?: string | null;
  },
): Promise<InvestmentTransaction[] | null> {
  let exerciseId: string | null = null;
  if (row.action === InvestmentAction.OPTION_EXERCISE) {
    exerciseId = row.id;
  } else if (
    EMPLOYEE_EXERCISE_LEG_ACTIONS.has(row.action) &&
    row.linkedTransactionId
  ) {
    // includes VOID: the partner is read by id as a record.
    const partner = await manager.getRepository(InvestmentTransaction).findOne({
      where: { id: row.linkedTransactionId, userId },
      select: ["id", "action"],
    });
    if (partner?.action === InvestmentAction.OPTION_EXERCISE) {
      exerciseId = partner.id;
    }
  }
  if (exerciseId === null) return null;
  // includes VOID: every row of the group, whatever its status.
  const exercise = await manager.getRepository(InvestmentTransaction).findOne({
    where: { id: exerciseId, userId },
  });
  if (!exercise) return null;
  // includes VOID: every row of the group, whatever its status.
  const legs = await manager.getRepository(InvestmentTransaction).find({
    where: { userId, linkedTransactionId: exerciseId },
    order: { createdAt: "ASC", id: "ASC" },
  });
  const linked = legs.filter((leg) =>
    EMPLOYEE_EXERCISE_LEG_ACTIONS.has(leg.action),
  );
  if (linked.length === 0) return null;
  return [exercise, ...linked];
}

/** The refusal of a generic edit of any row of an employee exercise. */
export function employeeExerciseEditLocked(): BadRequestException {
  return refuse(
    "errors.securities.employeeExerciseEditLocked",
    "Delete this exercise and record it again from Employee options",
  );
}

/**
 * Type the security a file importer writes an employee option event on as
 * `EMPLOYEE_OPTION` (spec 6.2): an untyped security, or one typed `OPTION`,
 * becomes one, as the data migration of spec 6.5
 * (`20261220193029_employee_option_security_type.sql`) typed the rows already
 * stored, setting the type alone. A security of any other type, or no
 * security, refuses the row: the importer's savepoint rolls it back and the
 * file names it. Inside the import's transaction, before the row is written.
 */
export async function typeImportedOptionEventSecurity(
  manager: EntityManager,
  userId: string,
  securityId: string | null,
): Promise<void> {
  const security = securityId
    ? await manager.getRepository(Security).findOne({
        where: { id: securityId, userId },
        select: ["id", "symbol", "securityType"],
      })
    : null;
  if (security?.securityType === EMPLOYEE_OPTION_TYPE) return;
  if (!security) {
    throw new Error(
      tr(
        "errors.securities.importOptionEventNoSecurity",
        "An employee option event names no security; the row was not imported.",
      ),
    );
  }
  if (security.securityType !== null && security.securityType !== "OPTION") {
    throw new Error(
      tr(
        "errors.securities.importOptionEventSecurityType",
        `An employee option event needs a security of type Employee Stock Option, and ${security.symbol} is of another type; the row was not imported.`,
        { symbol: security.symbol },
      ),
    );
  }
  await manager.update(
    Security,
    { id: security.id, userId },
    { securityType: EMPLOYEE_OPTION_TYPE },
  );
}
