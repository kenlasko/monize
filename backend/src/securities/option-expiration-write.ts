import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { numberFormatterFor } from "../common/number-locale.util";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import {
  HOLDING_QUANTITY_EPSILON,
  INVESTMENT_REPLAY_ORDER,
} from "./investment-replay.util";
import { NON_VOID_INVESTMENT_STATUS } from "./investment-row-effects.util";
import {
  ExpiryReplayPlace,
  expiryUnitsFor,
  positionBeforeExpiry,
} from "./option-expiry.util";

/**
 * The write rules of an `EXPIRATION` (`docs/specs/stock-options.md` sections
 * 6.2 and 7, SO-2), checked inside the write's own transaction before
 * anything is stored, by every entry point that writes one (the form's create
 * and update, bulk, the AI assistant and MCP, which all go through
 * `InvestmentTransactionsService.create` / `update`). A split refuses the
 * action outright (`EMBEDDED_INVESTMENT_SPLIT_ACTIONS`) and a schedule too
 * (`UNSCHEDULABLE_ACTIONS`).
 *
 * - only on a security typed `OPTION`;
 * - the quantity is the server's: the absolute position in the account and
 *   security just before the row in replay order. A request may omit it; one
 *   that states another figure is refused, and so is a flat position;
 * - no price, no commission, no funding account: total 0, no cash.
 */
export interface ExpirationWriteInput {
  readonly securityId: string | null | undefined;
  readonly accountId: string;
  readonly transactionDate: string;
  /** The quantity the request stated; `undefined` or `null` when it stated none. */
  readonly quantity?: number | string | null;
  /** The price the request stated, if any. */
  readonly price?: number | string | null;
  /** The commission the row would store, after the charge plan. */
  readonly commission: number;
  /** The funding account the row would store. */
  readonly fundingAccountId?: string | null;
  /** The row being edited: it is never part of the position it closes, and keeps its place in replay order. */
  readonly rowId?: string | null;
}

/** The quantity the row stores. */
export interface ExpirationWrite {
  readonly quantity: number;
}

export function stated(
  value: number | string | null | undefined,
): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

/** Refuse the request or return the quantity the row stores. Reads only. */
export async function resolveExpirationWrite(
  manager: EntityManager,
  userId: string,
  input: ExpirationWriteInput,
): Promise<ExpirationWrite> {
  const security = input.securityId
    ? await manager.getRepository(Security).findOne({
        where: { id: input.securityId, userId },
        select: ["id", "symbol", "securityType"],
      })
    : null;
  if (!security || security.securityType !== "OPTION") {
    throw new BadRequestException(
      tr(
        "errors.securities.expirationNeedsOption",
        "An expiry can only be recorded on a security of type Option. Set the security's type to Option, or record a sale or removal instead.",
      ),
    );
  }

  const price = stated(input.price);
  if (
    (price !== null && price !== 0) ||
    (Number(input.commission) || 0) !== 0 ||
    !!input.fundingAccountId
  ) {
    throw new BadRequestException(
      tr(
        "errors.securities.expirationTakesNoAmounts",
        "An expiry moves no cash: leave the price, the commission and the funding account empty.",
      ),
    );
  }

  const rows = await manager.getRepository(InvestmentTransaction).find({
    where: {
      userId,
      accountId: input.accountId,
      securityId: security.id,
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
  const units = expiryUnitsFor(positionBeforeExpiry(rows, place));
  const symbol = security.symbol;
  if (units <= HOLDING_QUANTITY_EPSILON) {
    throw new BadRequestException(
      tr(
        "errors.securities.expirationNoPosition",
        `No position in ${symbol} is open in this account on ${input.transactionDate}, so there is nothing to expire.`,
        { symbol, transactionDate: input.transactionDate },
      ),
    );
  }
  const requested = stated(input.quantity);
  if (
    requested !== null &&
    (!Number.isFinite(requested) ||
      Math.abs(requested - units) > HOLDING_QUANTITY_EPSILON)
  ) {
    const quantity = await formatUnits(manager, userId, units);
    throw new BadRequestException(
      tr(
        "errors.securities.expirationQuantityMismatch",
        `An expiry closes the whole position: ${quantity} units of ${symbol} on ${input.transactionDate}. Leave the quantity empty, or enter ${quantity}.`,
        { symbol, transactionDate: input.transactionDate, quantity },
      ),
    );
  }
  return { quantity: units };
}

/** `units` in the person's own number format, with the decimals it carries. */
export async function formatUnits(
  manager: EntityManager,
  userId: string,
  units: number,
): Promise<string> {
  const prefs = await manager.getRepository(UserPreference).findOne({
    where: { userId },
    select: ["userId", "numberFormat", "language"],
  });
  const fraction = units.toFixed(8).replace(/0+$/, "").split(".")[1] ?? "";
  return numberFormatterFor(prefs?.numberFormat, prefs?.language).formatNumber(
    units,
    fraction.length,
  );
}

/** Whether `action` is the traded option expiry, the one action these rules hold. */
export function isExpirationAction(
  action: InvestmentAction | string | null | undefined,
): boolean {
  return action === InvestmentAction.EXPIRATION;
}
