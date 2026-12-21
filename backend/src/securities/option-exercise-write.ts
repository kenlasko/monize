import { BadRequestException, ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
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
import { OptionRight, Security } from "./entities/security.entity";
import {
  HOLDING_QUANTITY_EPSILON,
  INVESTMENT_REPLAY_ORDER,
} from "./investment-replay.util";
import { NON_VOID_INVESTMENT_STATUS } from "./investment-row-effects.util";
import { formatUnits, stated } from "./option-expiration-write";
import { ExpiryReplayPlace, positionBeforeExpiry } from "./option-expiry.util";
import { stockLegActionFor } from "./option-exercise.util";

/**
 * The write rules of an `EXERCISE` or `ASSIGNMENT` (`docs/specs/stock-options.md`
 * sections 6.2, 6.3 and 7, SO-3), checked inside the write's own transaction
 * before anything is stored, by every entry point that writes one: the form's
 * create and update, bulk, the AI assistant and MCP, all of which go through
 * `InvestmentTransactionsService.create` / `update`, and their previews. A
 * split refuses the actions outright (`EMBEDDED_INVESTMENT_SPLIT_ACTIONS`) and
 * a schedule too (`UNSCHEDULABLE_ACTIONS`).
 *
 * - only on a security typed `OPTION` with an underlying (not itself an
 *   option), a call or put and a strike;
 * - an `EXERCISE` closes at most the long position, an `ASSIGNMENT` at most
 *   the written one, in that account just before the row in replay order;
 * - the option leg stores the strike as its price, total 0 and no cash; a
 *   stated price other than the strike is refused, not ignored;
 * - the stock settles in an investment account of the caller's that can hold
 *   securities (default: the option's).
 */
export interface ExerciseWriteInput {
  readonly action: InvestmentAction | string;
  readonly securityId: string | null | undefined;
  /** The account holding the option position. */
  readonly accountId: string;
  /** The account the stock settles in; the option's when absent. */
  readonly settlementAccountId?: string | null;
  readonly transactionDate: string;
  readonly quantity?: number | string | null;
  /** The price the request stated, if any. */
  readonly price?: number | string | null;
  /** The row being edited: never part of the position it closes, and keeps its place in replay order. */
  readonly rowId?: string | null;
}

/** What both legs store, resolved from the option's terms. */
export interface ExerciseWrite {
  readonly optionSecurityId: string;
  readonly symbol: string;
  readonly underlyingSecurityId: string;
  readonly right: OptionRight;
  readonly strike: number;
  readonly stockAction: InvestmentAction.BUY | InvestmentAction.SELL;
  readonly quantity: number;
  readonly settlementAccountId: string;
}

/** Refuse the request or return what the two legs store. Reads only. */
export async function resolveExerciseWrite(
  manager: EntityManager,
  userId: string,
  input: ExerciseWriteInput,
): Promise<ExerciseWrite> {
  const security = input.securityId
    ? await manager.getRepository(Security).findOne({
        where: { id: input.securityId, userId },
      })
    : null;
  if (!security || security.securityType !== "OPTION") {
    throw new BadRequestException(
      tr(
        "errors.securities.exerciseNeedsOption",
        "An exercise or an assignment can only be recorded on a security of type Option. Set the security's type to Option, or record a sale or removal instead.",
      ),
    );
  }
  const symbol = security.symbol;
  const strike =
    security.strikePrice === null || security.strikePrice === undefined
      ? null
      : Number(security.strikePrice);
  const right =
    security.optionRight === "CALL" || security.optionRight === "PUT"
      ? security.optionRight
      : null;
  const underlying = security.underlyingSecurityId
    ? await manager.getRepository(Security).findOne({
        where: { id: security.underlyingSecurityId, userId },
        select: ["id", "securityType"],
      })
    : null;
  if (
    !underlying ||
    right === null ||
    strike === null ||
    !Number.isFinite(strike) ||
    strike <= 0
  ) {
    throw new BadRequestException(
      tr(
        "errors.securities.exerciseNeedsTerms",
        `Set the underlying security, call or put, and strike of ${symbol} before recording an exercise or an assignment of it.`,
        { symbol },
      ),
    );
  }
  if (
    underlying.securityType === "OPTION" ||
    underlying.securityType === "EMPLOYEE_OPTION"
  ) {
    throw new BadRequestException(
      tr(
        "errors.securities.exerciseUnderlyingIsOption",
        `The underlying security of ${symbol} is itself an option. Link the stock the option is on before recording an exercise or an assignment.`,
        { symbol },
      ),
    );
  }

  const price = stated(input.price);
  if (price !== null && price !== 0 && Math.abs(price - strike) > 1e-10) {
    const formatted = await formatUnits(manager, userId, strike);
    throw new BadRequestException(
      tr(
        "errors.securities.exercisePriceIsStrike",
        `An exercise or an assignment trades at the strike, ${formatted}. Leave the price empty, or enter the strike.`,
        { strike: formatted },
      ),
    );
  }

  const settlementAccountId = input.settlementAccountId || input.accountId;
  for (const accountId of new Set([input.accountId, settlementAccountId])) {
    await assertHoldsSecurities(manager, userId, accountId);
  }

  const quantity = stated(input.quantity);
  if (
    quantity === null ||
    !Number.isFinite(quantity) ||
    quantity <= HOLDING_QUANTITY_EPSILON
  ) {
    throw new BadRequestException(
      tr(
        "errors.securities.exerciseQuantityRequired",
        "Enter the units an exercise or an assignment closes: contracts times the contract size, greater than zero.",
      ),
    );
  }

  const position = await positionBefore(manager, userId, {
    accountId: input.accountId,
    securityId: security.id,
    transactionDate: input.transactionDate,
    rowId: input.rowId ?? null,
  });
  const exercise = input.action === InvestmentAction.EXERCISE;
  const open = exercise ? position : -position;
  if (open <= HOLDING_QUANTITY_EPSILON) {
    throw new BadRequestException(
      exercise
        ? tr(
            "errors.securities.exerciseNoLongPosition",
            `No position in ${symbol} is held in this account on ${input.transactionDate}, so there is nothing to exercise. A written option is assigned, not exercised.`,
            { symbol, transactionDate: input.transactionDate },
          )
        : tr(
            "errors.securities.assignmentNoWrittenPosition",
            `No written position in ${symbol} is open in this account on ${input.transactionDate}, so there is nothing to assign. An option you hold is exercised, not assigned.`,
            { symbol, transactionDate: input.transactionDate },
          ),
    );
  }
  if (quantity > open + HOLDING_QUANTITY_EPSILON) {
    const formatted = await formatUnits(manager, userId, open);
    throw new BadRequestException(
      exercise
        ? tr(
            "errors.securities.exerciseExceedsPosition",
            `An exercise closes at most the ${formatted} units of ${symbol} held in this account on ${input.transactionDate}.`,
            {
              symbol,
              transactionDate: input.transactionDate,
              quantity: formatted,
            },
          )
        : tr(
            "errors.securities.assignmentExceedsPosition",
            `An assignment closes at most the ${formatted} units of ${symbol} written in this account on ${input.transactionDate}.`,
            {
              symbol,
              transactionDate: input.transactionDate,
              quantity: formatted,
            },
          ),
    );
  }

  return {
    optionSecurityId: security.id,
    symbol,
    underlyingSecurityId: underlying.id,
    right,
    strike,
    stockAction: stockLegActionFor(input.action, right),
    quantity,
    settlementAccountId,
  };
}

/** The account is the caller's and can hold a position (a brokerage or a standalone investment account). */
async function assertHoldsSecurities(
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
    throw new BadRequestException(
      tr(
        "errors.securities.exerciseAccountCannotHold",
        "An exercise or an assignment settles in one of your investment accounts that holds securities. Choose a brokerage or investment account.",
      ),
    );
  }
}

/** The position in the option just before the row, in replay order. */
async function positionBefore(
  manager: EntityManager,
  userId: string,
  input: {
    accountId: string;
    securityId: string;
    transactionDate: string;
    rowId: string | null;
  },
): Promise<number> {
  const rows = await manager.getRepository(InvestmentTransaction).find({
    where: {
      userId,
      accountId: input.accountId,
      securityId: input.securityId,
      // Rows as effects: a VOID transaction moved no units.
      status: NON_VOID_INVESTMENT_STATUS,
    },
    select: ["id", "action", "quantity", "transactionDate", "createdAt"],
    order: INVESTMENT_REPLAY_ORDER,
  });
  // An edited row keeps its `created_at`, so it keeps its place among the
  // rows of whatever date it now carries.
  const editedCreatedAt = input.rowId
    ? (rows.find((row) => row.id === input.rowId)?.createdAt ??
      (
        await manager.getRepository(InvestmentTransaction).findOne({
          where: { id: input.rowId, userId },
          select: ["id", "createdAt"],
        })
      )?.createdAt ??
      null)
    : null;
  const place: ExpiryReplayPlace = input.rowId
    ? {
        transactionDate: input.transactionDate,
        createdAt: editedCreatedAt,
        id: input.rowId,
      }
    : { transactionDate: input.transactionDate };
  return positionBeforeExpiry(rows, place);
}

/** The fields an exercise or assignment's option leg never takes. */
export interface ExerciseRequestExtras {
  readonly accruedInterest?: number | string | null;
  readonly incomeCategoryId?: string | null;
  readonly bondInstrumentId?: string | null;
}

/**
 * Refuse what an exercise or an assignment does not take: accrued interest,
 * an income category or a bond series. A charge, a commission and a funding
 * account are the stock leg's, as for any BUY or SELL. Pure; before any write.
 */
export function assertExerciseRequestExtras(
  extras: ExerciseRequestExtras,
): void {
  if (
    (Number(extras.accruedInterest) || 0) !== 0 ||
    !!extras.incomeCategoryId ||
    !!extras.bondInstrumentId
  ) {
    throw new BadRequestException(
      tr(
        "errors.securities.exerciseTakesNoExtras",
        "An exercise or an assignment takes no accrued interest, income category or bond series.",
      ),
    );
  }
}

function optionChanged(): ConflictException {
  return new ConflictException(
    tr(
      "errors.securities.exerciseOptionChanged",
      "The option's terms or position changed while this exercise was being recorded. Review it and try again.",
    ),
  );
}

/**
 * The resolution read inside the write transaction, under the holdings lock,
 * is the one the stock leg's request was built from; a concurrent change of
 * the option's terms or of the accounts refuses the write before anything is
 * written. Pure.
 */
export function assertSameExercise(
  planned: ExerciseWrite,
  current: ExerciseWrite,
): void {
  if (
    planned.optionSecurityId !== current.optionSecurityId ||
    planned.underlyingSecurityId !== current.underlyingSecurityId ||
    planned.stockAction !== current.stockAction ||
    planned.strike !== current.strike ||
    planned.quantity !== current.quantity ||
    planned.settlementAccountId !== current.settlementAccountId
  ) {
    throw optionChanged();
  }
}

/** The fields of an edit request an exercise pair's edit reads. */
export interface ExercisePairEditRequest extends ExerciseRequestExtras {
  readonly action?: InvestmentAction | string;
  readonly securityId?: string | null;
  readonly price?: number | string | null;
  readonly settlementAccountId?: string | null;
  readonly destinationAccountId?: string | null;
}

/**
 * What an edit of either leg of an exercise or assignment cannot change: the
 * action, the security and the price (the stock leg's are derived from the
 * option, the option leg's price is the strike), and nothing a BUY or SELL at
 * the strike does not take. `stockLeg` is the edited row when it is the stock
 * leg, `null` when the option leg is edited. A field the form resends
 * unchanged is not a change. Pure; before any write.
 */
export function assertExercisePairEdit(
  edited: Pick<
    InvestmentTransaction,
    "action" | "securityId" | "price" | "accountId"
  >,
  request: ExercisePairEditRequest,
  stockLeg: Pick<InvestmentTransaction, "id"> | null,
): void {
  assertExerciseRequestExtras(request);
  const price = stated(request.price);
  const priceChanged =
    price !== null &&
    (Number.isNaN(price) ||
      ((stockLeg !== null || price !== 0) && price !== Number(edited.price)));
  const settlementOnStockLeg =
    stockLeg !== null &&
    !!request.settlementAccountId &&
    request.settlementAccountId !== edited.accountId;
  if (
    (request.action !== undefined && request.action !== edited.action) ||
    (request.securityId !== undefined &&
      request.securityId !== edited.securityId) ||
    priceChanged ||
    settlementOnStockLeg ||
    !!request.destinationAccountId
  ) {
    throw new BadRequestException(
      tr(
        "errors.securities.exercisePairEditLocked",
        "An exercise or an assignment trades the option's underlying security at its strike. Change the units, the date, the accounts or the fees; to change anything else, delete it and record it again.",
      ),
    );
  }
}
