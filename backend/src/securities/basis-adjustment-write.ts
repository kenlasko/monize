import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { numberFormatterFor, type NumberT } from "../common/number-locale.util";
import { decimalPlacesFor } from "../common/format-currency.util";
import { FIAT_MONEY_DECIMALS, roundMoney } from "../common/round.util";
import { loadCurrencyDecimalPlaces } from "../currencies/currency-decimal-places";
import { tr } from "../i18n/translate";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import {
  applyBasisAdjustment,
  BASIS_ADJUSTMENT_TOLERANCE,
  HOLDING_QUANTITY_EPSILON,
  INVESTMENT_REPLAY_ORDER,
  isBasisAdjustment,
} from "./investment-replay.util";
import { NON_VOID_INVESTMENT_STATUS } from "./investment-row-effects.util";
import { type ExpiryReplayPlace, precedes } from "./option-expiry.util";
import {
  type ReplayedBasisGap,
  replayPositionBasis,
} from "./position-basis-replay";

/**
 * The write rules of an `ADJUST_COST_BASIS` (`docs/specs/adjust-cost-basis.md`
 * section 4), checked inside the write's own transaction before anything is
 * stored, by every entry point that writes one: the form's create and update,
 * a bulk write, the assistant and MCP, their previews, and the return from
 * VOID. A split refuses the action (`EMBEDDED_INVESTMENT_SPLIT_ACTIONS`) and
 * so does a schedule (`UNSCHEDULABLE_ACTIONS`).
 */

/** Which position, and where in its replay order the row sits. */
export interface PositionBasisPlace {
  readonly accountId: string;
  readonly securityId: string;
  readonly transactionDate: string;
  /** The row being edited: it keeps its place and is never part of what it adjusts. */
  readonly rowId?: string | null;
}

/** A position just before a place in replay order, in the security's currency. */
export interface PositionBasisBefore {
  readonly quantity: number;
  /** Unrounded, as the replay holds it. A figure only when `basisGap` is null. */
  readonly costBasis: number;
  readonly basisGap: ReplayedBasisGap | null;
  /**
   * The date of the entry that made the basis unknown; null when the basis is
   * known, or when no entry of this account did.
   */
  readonly basisUnknownSince: string | null;
  readonly currencyCode: string;
  readonly symbol: string;
}

/**
 * What a request states about an adjustment: one of the two, or both when the
 * change was already worked out from the target and shown to the person. Both
 * must still agree when the row is written.
 */
export interface BasisAdjustmentStatement {
  /** The signed change of the position's total cost. */
  readonly basisAdjustment?: number | string | null;
  /** The total cost the statement shows. */
  readonly targetCostBasis?: number | string | null;
}

export interface BasisAdjustmentWriteInput extends BasisAdjustmentStatement {
  readonly accountId: string;
  readonly securityId: string | null | undefined;
  readonly transactionDate: string;
  readonly rowId?: string | null;
  readonly quantity?: number | string | null;
  readonly price?: number | string | null;
  /** The commission the row would store, after the charge plan. */
  readonly commission: number;
  readonly fundingAccountId?: string | null;
}

/** The change the row stores, and what it does to the position. */
export interface BasisAdjustmentWrite {
  readonly basisAdjustment: number;
  /** The statement's figure the change was worked out from, when one was given. */
  readonly targetCostBasis?: number;
  /** The basis before the row and with it applied; null when it was not judged. */
  readonly costBasisBefore: number | null;
  readonly costBasisAfter: number | null;
}

function isStated(value: number | string | null | undefined): boolean {
  return value !== undefined && value !== null && value !== "";
}

/** Whether a request states either form of an adjustment. */
export function statesBasisAdjustment(
  statement: BasisAdjustmentStatement,
): boolean {
  return (
    isStated(statement.basisAdjustment) || isStated(statement.targetCostBasis)
  );
}

/**
 * Refuse an adjustment stated on an action that takes none. The column also
 * holds what an option exercise's stock leg carries, which only the server
 * derives (SO-6), so no other action may state it.
 */
export function assertBasisAdjustmentAction(
  action: InvestmentAction | string,
  statement: BasisAdjustmentStatement,
): void {
  if (isBasisAdjustment(action) || !statesBasisAdjustment(statement)) return;
  throw new BadRequestException(
    tr(
      "errors.securities.basisAdjustmentOnlyForAction",
      "Only an Adjust Cost Basis transaction takes a change in cost basis. Choose that transaction type, or leave the change out.",
    ),
  );
}

/**
 * The position just before `place`, replayed as every other surface replays it
 * (`replayPositionBasis`), in the security's own currency. Every account's rows
 * of the security are read, because a transferred position takes its basis from
 * the account it left. Reads only.
 */
export async function readPositionBasisBefore(
  manager: EntityManager,
  userId: string,
  place: PositionBasisPlace,
): Promise<PositionBasisBefore | null> {
  const security = await manager.getRepository(Security).findOne({
    where: { id: place.securityId, userId },
    select: ["id", "symbol", "currencyCode"],
  });
  if (!security) return null;

  const ledger = await manager.getRepository(InvestmentTransaction).find({
    where: {
      userId,
      securityId: security.id,
      // Rows as effects: a VOID transaction moved no units and no basis.
      status: NON_VOID_INVESTMENT_STATUS,
    },
    order: INVESTMENT_REPLAY_ORDER,
  });
  const replayPlace: ExpiryReplayPlace = place.rowId
    ? {
        transactionDate: place.transactionDate,
        createdAt: await createdAtOf(manager, userId, ledger, place.rowId),
        id: place.rowId,
      }
    : { transactionDate: place.transactionDate };
  const rows = ledger
    .filter((row) => row.id !== place.rowId && precedes(row, replayPlace))
    .map((row) => ({ ...row, security }) as InvestmentTransaction);

  const { positions, steps } = replayPositionBasis(rows, {
    settlement: { own: new Map(), brokerage: new Map() },
    // A lot brought in from outside carries its basis in its own price.
    orphanTransferIn: "own_row",
    inSecurityCurrency: true,
  });
  const position = positions.get(`${place.accountId}:${security.id}`);
  const basisGap = position?.basisGap ?? null;
  return {
    quantity: position?.quantity ?? 0,
    costBasis: position?.costBasis ?? 0,
    basisGap,
    basisUnknownSince:
      basisGap === null
        ? null
        : unknownSince(
            rows
              .filter((row) => row.accountId === place.accountId)
              .map((row) => ({
                date: row.transactionDate,
                gap: steps.get(row)?.basisGap ?? null,
              })),
          ),
    currencyCode: security.currencyCode,
    symbol: security.symbol,
  };
}

/** The first date of the last unbroken run of entries with an unknown basis. */
function unknownSince(
  entries: readonly { date: string; gap: ReplayedBasisGap | null }[],
): string | null {
  const lastKnown = entries
    .map((entry) => entry.gap === null)
    .lastIndexOf(true);
  return entries[lastKnown + 1]?.date ?? null;
}

/** An edited row's `created_at`, whatever its status: a VOID row is not in the ledger read. */
async function createdAtOf(
  manager: EntityManager,
  userId: string,
  ledger: readonly InvestmentTransaction[],
  rowId: string,
): Promise<Date | null> {
  const loaded = ledger.find((row) => row.id === rowId);
  if (loaded) return loaded.createdAt;
  // includes VOID: a row is read here for its place alone.
  const stored = await manager.getRepository(InvestmentTransaction).findOne({
    where: { id: rowId, userId },
    select: ["id", "createdAt"],
  });
  return stored?.createdAt ?? null;
}

/**
 * Refuse the request, or return the change the row stores. A target is
 * resolved against the basis at the row's place, so the figure stored is the
 * one that gives the statement's basis under the lock this runs in. A request
 * that states the change as well (a confirmed card does) is refused when the
 * history has moved since: another row of the same batch, or an edit in
 * between, would otherwise store a change that gives neither the statement's
 * figure nor what the card showed. Reads only.
 */
export async function resolveBasisAdjustmentWrite(
  manager: EntityManager,
  userId: string,
  input: BasisAdjustmentWriteInput,
): Promise<BasisAdjustmentWrite> {
  const stated = statedNumber(input.targetCostBasis);
  // To the places the request accepts, or a card could show a target that the
  // write it signs then refuses.
  const target =
    stated === null ? null : roundMoney(stated, FIAT_MONEY_DECIMALS);
  const change = statedNumber(input.basisAdjustment);
  if (
    (target === null && change === null) ||
    Number.isNaN(target) ||
    Number.isNaN(change)
  ) {
    throw new BadRequestException(
      tr(
        "errors.securities.basisAdjustmentStateOne",
        "Enter one of the two: the change in cost basis, or the cost basis your statement shows.",
      ),
    );
  }
  if (
    [input.quantity, input.price, input.commission].some(
      (value) => isStated(value) && Number(value) !== 0,
    ) ||
    !!input.fundingAccountId
  ) {
    throw new BadRequestException(
      tr(
        "errors.securities.basisAdjustmentTakesNoAmounts",
        "An Adjust Cost Basis transaction changes the cost basis only. Leave the quantity, the price, the commission and the funding account empty.",
      ),
    );
  }

  const before = input.securityId
    ? await readPositionBasisBefore(manager, userId, {
        accountId: input.accountId,
        securityId: input.securityId,
        transactionDate: input.transactionDate,
        rowId: input.rowId,
      })
    : null;
  if (!before) {
    throw new BadRequestException(
      tr(
        "errors.securities.securityIdRequired",
        `Security ID is required for ${InvestmentAction.ADJUST_COST_BASIS} transactions`,
        { action: InvestmentAction.ADJUST_COST_BASIS },
      ),
    );
  }
  assertAdjustable(before, input.transactionDate);

  const adjustment =
    target === null
      ? roundMoney(change ?? 0, FIAT_MONEY_DECIMALS)
      : await changeToTarget(manager, before, target);
  const { symbol } = before;
  const date = input.transactionDate;
  if (
    target !== null &&
    change !== null &&
    Math.abs(adjustment - change) > BASIS_ADJUSTMENT_TOLERANCE
  ) {
    const basis = await formatBasis(manager, userId, before);
    throw new BadRequestException(
      tr(
        "errors.securities.basisAdjustmentOutdated",
        `The cost basis of ${symbol} on ${date} is ${basis}, so this change no longer gives the cost basis you entered. Enter the adjustment again.`,
        { symbol, date, basis },
      ),
    );
  }
  if (adjustment === 0) {
    const basis = await formatBasis(manager, userId, before);
    throw new BadRequestException(
      tr(
        "errors.securities.basisAdjustmentZero",
        `The cost basis of ${symbol} on ${date} is ${basis}, and this would not change it. Enter another amount.`,
        { symbol, date, basis },
      ),
    );
  }
  const effect = applyBasisAdjustment(before, adjustment);
  if (!effect.known) {
    const basis = await formatBasis(manager, userId, before);
    throw new BadRequestException(
      tr(
        "errors.securities.basisAdjustmentBelowZero",
        `This would take the cost basis of ${symbol} below zero. It is ${basis} on ${date}.`,
        { symbol, date, basis },
      ),
    );
  }
  return {
    basisAdjustment: adjustment,
    ...(target !== null ? { targetCostBasis: target } : {}),
    costBasisBefore: roundMoney(before.costBasis, FIAT_MONEY_DECIMALS),
    costBasisAfter: roundMoney(effect.costBasis, FIAT_MONEY_DECIMALS),
  };
}

/** The figure a request states: null when it states none, NaN when it is no number. */
function statedNumber(
  value: number | string | null | undefined,
): number | null {
  if (!isStated(value)) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : Number.NaN;
}

/**
 * The change that takes a position to the statement's figure. An averaged basis
 * carries fractions of a cent the person is never shown, so a target equal to
 * the basis at the currency's own places is no change, not one of -0.0033.
 */
async function changeToTarget(
  manager: EntityManager,
  before: PositionBasisBefore,
  target: number,
): Promise<number> {
  const { costBasis, currencyCode } = before;
  const places = Math.min(
    decimalPlacesFor(
      currencyCode,
      await loadCurrencyDecimalPlaces(manager, [currencyCode]),
    ),
    FIAT_MONEY_DECIMALS,
  );
  if (roundMoney(costBasis, places) === target) return 0;
  return roundMoney(target - costBasis, FIAT_MONEY_DECIMALS);
}

/** An adjustment as it is stored, or the row an edit turns into one. */
export interface StoredBasisAdjustmentRow {
  readonly id: string;
  readonly accountId: string;
  readonly securityId: string | null;
  readonly action: InvestmentAction | string;
  readonly transactionDate: string;
  readonly basisAdjustment: number | null;
  readonly status: TransactionStatus;
}

/** What an edit states; a field left out keeps the row's own. */
export interface BasisAdjustmentEdit extends BasisAdjustmentStatement {
  readonly accountId?: string;
  readonly securityId?: string | null;
  readonly transactionDate?: string;
  readonly status?: TransactionStatus;
  readonly quantity?: number | null;
  readonly price?: number | null;
  readonly commission: number;
  readonly fundingAccountId?: string | null;
}

/**
 * The change an edited ADJUST_COST_BASIS stores, for `update()` and the edit
 * preview alike. Judged again only when the edit moves the row, changes its
 * amount, turns it into an adjustment or brings it back from VOID: a note on a
 * row whose surroundings have since changed stays editable. The forms resend
 * every field, so an amount equal to the stored one is no request. Reads only.
 */
export async function resolveEditedBasisAdjustment(
  manager: EntityManager,
  userId: string,
  stored: StoredBasisAdjustmentRow,
  edit: BasisAdjustmentEdit,
): Promise<BasisAdjustmentWrite> {
  const place = {
    accountId: edit.accountId ?? stored.accountId,
    securityId:
      edit.securityId !== undefined ? edit.securityId : stored.securityId,
    transactionDate: edit.transactionDate ?? stored.transactionDate,
  };
  const storedAmount = isBasisAdjustment(stored.action)
    ? stored.basisAdjustment
    : null;
  const byTarget = isStated(edit.targetCostBasis);
  const amount = isStated(edit.basisAdjustment)
    ? Number(edit.basisAdjustment)
    : byTarget
      ? null
      : storedAmount;
  const restored =
    stored.status === TransactionStatus.VOID &&
    (edit.status ?? stored.status) !== TransactionStatus.VOID;
  const statesOther =
    !!Number(edit.quantity) || !!Number(edit.price) || !!edit.fundingAccountId;

  if (
    storedAmount !== null &&
    amount === storedAmount &&
    !byTarget &&
    !restored &&
    !statesOther &&
    place.accountId === stored.accountId &&
    place.securityId === stored.securityId &&
    place.transactionDate === stored.transactionDate
  ) {
    return {
      basisAdjustment: storedAmount,
      costBasisBefore: null,
      costBasisAfter: null,
    };
  }
  return resolveBasisAdjustmentWrite(manager, userId, {
    ...place,
    rowId: stored.id,
    basisAdjustment: amount,
    targetCostBasis: edit.targetCostBasis,
    quantity: edit.quantity,
    price: edit.price,
    commission: edit.commission,
    fundingAccountId: edit.fundingAccountId,
  });
}

/**
 * Refuse the return of a VOID adjustment the position can no longer take: the
 * rows around it may have changed while it had no effect. Reads only; the
 * caller holds the row's lock.
 */
export async function assertBasisAdjustmentRestorable(
  manager: EntityManager,
  userId: string,
  row: Pick<
    StoredBasisAdjustmentRow,
    "id" | "accountId" | "securityId" | "transactionDate"
  >,
): Promise<void> {
  // includes VOID: the row itself, for the change it carries.
  const stored = await manager.getRepository(InvestmentTransaction).findOne({
    where: { id: row.id, userId },
    select: ["id", "basisAdjustment"],
  });
  await resolveBasisAdjustmentWrite(manager, userId, {
    accountId: row.accountId,
    securityId: row.securityId,
    transactionDate: row.transactionDate,
    rowId: row.id,
    basisAdjustment: stored?.basisAdjustment ?? null,
    commission: 0,
  });
}

/** The figures of an adjustment a preview resolved; absent for every other action. */
export interface BasisAdjustmentFigures {
  /**
   * The signed change the commit states and stores, in the security's
   * currency, worked out by the preview when the request gave a target.
   */
  readonly basisAdjustment?: number;
  /** The statement's figure the change was worked out from; absent when the change was stated. */
  readonly targetCostBasis?: number;
  /**
   * The position's cost basis just before the row and with it applied; null on
   * an edit that moves neither the row nor its amount.
   */
  readonly costBasisBefore?: number | null;
  readonly costBasisAfter?: number | null;
}

/** What a confirmation card shows of an adjustment, and nothing for another action. */
export function basisAdjustmentPreviewFields(
  preview: BasisAdjustmentFigures,
): BasisAdjustmentFigures {
  if (preview.basisAdjustment === undefined) return {};
  return {
    basisAdjustment: preview.basisAdjustment,
    costBasisBefore: preview.costBasisBefore,
    costBasisAfter: preview.costBasisAfter,
  };
}

/**
 * What the commit states: the change the card showed, with the statement's
 * figure it came from, so the write refuses when the two no longer agree.
 */
export function basisAdjustmentWriteFields(
  preview: Pick<BasisAdjustmentFigures, "basisAdjustment" | "targetCostBasis">,
): { basisAdjustment?: number; targetCostBasis?: number } {
  if (preview.basisAdjustment === undefined) return {};
  return {
    basisAdjustment: preview.basisAdjustment,
    ...(preview.targetCostBasis !== undefined
      ? { targetCostBasis: preview.targetCostBasis }
      : {}),
  };
}

/** Refuse a position with no cost of held shares to change, or none that is known. */
function assertAdjustable(before: PositionBasisBefore, date: string): void {
  const { symbol, quantity, basisGap, basisUnknownSince } = before;
  if (quantity < -HOLDING_QUANTITY_EPSILON) {
    throw new BadRequestException(
      tr(
        "errors.securities.basisAdjustmentShort",
        `The position in ${symbol} is short on ${date}. Only the cost basis of shares you hold can be adjusted.`,
        { symbol, date },
      ),
    );
  }
  if (quantity <= HOLDING_QUANTITY_EPSILON) {
    throw new BadRequestException(
      tr(
        "errors.securities.basisAdjustmentNoPosition",
        `This account holds no ${symbol} on ${date}, so there is no cost basis to adjust. Check the date and the account.`,
        { symbol, date },
      ),
    );
  }
  if (basisGap === null) return;
  throw new BadRequestException(
    basisUnknownSince === null
      ? tr(
          "errors.securities.basisAdjustmentUnknownBasis",
          `The cost basis of ${symbol} on ${date} is unknown, because the shares came from a position whose cost is unknown. Correct that position first.`,
          { symbol, date },
        )
      : tr(
          "errors.securities.basisAdjustmentUnknownBasisSince",
          `The cost basis of ${symbol} is unknown since ${basisUnknownSince}, because an entry on that date does not say what its shares cost, or lowers the cost basis by more than it was. Correct that entry first; an Add Shares entry takes a cost per share.`,
          { symbol, since: basisUnknownSince },
        ),
  );
}

/** The basis in the person's own number format. */
async function formatBasis(
  manager: EntityManager,
  userId: string,
  before: PositionBasisBefore,
): Promise<string> {
  const prefs = await manager.getRepository(UserPreference).findOne({
    where: { userId },
    select: ["userId", "numberFormat", "language"],
  });
  const format: NumberT = numberFormatterFor(
    prefs?.numberFormat,
    prefs?.language,
  );
  return format.formatCurrency(before.costBasis, before.currencyCode);
}
