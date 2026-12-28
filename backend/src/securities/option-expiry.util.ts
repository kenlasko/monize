import { roundToDecimals } from "../common/round.util";
import { InvestmentAction } from "./entities/investment-transaction.entity";
import {
  applyActionToQuantity,
  HOLDING_QUANTITY_EPSILON,
  SHARE_MOVING_ACTIONS,
} from "./investment-replay.util";

/**
 * The expiry of a traded option (`docs/specs/stock-options.md` sections 7 and
 * 11, SO-2 and SO-5), as pure functions every fold and every valuation reads,
 * so the four basis folds cannot disagree about what an `EXPIRATION` realized
 * and the valuation surfaces cannot disagree about which position is past its
 * expiry.
 */

/** What an `EXPIRATION` does to a position's quantity and basis. */
export interface ExpiryEffect {
  /** The side the row closed: `none` when the position was already flat. */
  side: "long" | "short" | "none";
  /** The units it closed, never more than the position held. */
  units: number;
  /**
   * The basis it relieved (a long) or the credit it relieved (a written
   * position), unsigned. For a long the realized gain is `-relieved`, as a
   * sale at 0 is; for a written position it is `+relieved`, as a cover at a
   * cost of 0 is.
   */
  relieved: number;
  /** `costBasis` after the row: a long's less its relieved basis, a short's credit (a negative basis) less the credit relieved. */
  costBasis: number;
}

/**
 * Close `units` of a position of `quantity` units whose total basis is
 * `costBasis` (a written position's is minus its credit, as every fold keeps
 * a short's). The quantity itself still moves through `applyActionToQuantity`;
 * this is only the basis treatment.
 */
export function expirePosition(
  quantity: number,
  costBasis: number,
  units: number,
): ExpiryEffect {
  const stated = Math.max(Number(units) || 0, 0);
  if (quantity > HOLDING_QUANTITY_EPSILON) {
    const closed = Math.min(stated, quantity);
    const relieved = (costBasis * closed) / quantity;
    return {
      side: "long",
      units: closed,
      relieved,
      costBasis: costBasis - relieved,
    };
  }
  if (quantity < -HOLDING_QUANTITY_EPSILON) {
    const closed = Math.min(stated, -quantity);
    const relieved = (-costBasis * closed) / -quantity;
    return {
      side: "short",
      units: closed,
      relieved,
      costBasis: costBasis + relieved,
    };
  }
  return { side: "none", units: 0, relieved: 0, costBasis };
}

/** The gain an expiry realizes: minus a long's basis, plus a written position's credit. */
export function expiryRealizedGain(effect: ExpiryEffect): number {
  if (effect.side === "long") return -effect.relieved;
  if (effect.side === "short") return effect.relieved;
  return 0;
}

/** The security fields the expiry rule reads. */
export interface ExpiringSecurity {
  readonly securityType?: string | null;
  readonly expirationDate?: string | null;
}

/**
 * Whether `security` is a traded option past its expiry on `day`
 * (YYYY-MM-DD): typed `OPTION`, with an `expiration_date` before `day`. The
 * expiration date is the last day it can be exercised, so on that day it is
 * still live. Such an option has no current price: a valuation on `day` reads
 * it as missing a price, never at its last close as if live.
 *
 * Every surface that values a position on a day, today or a day in a series,
 * asks this, so none of them values an expired option another does not.
 */
export function isOptionPastExpiry(
  security: ExpiringSecurity | null | undefined,
  day: string,
): boolean {
  return (
    security?.securityType === "OPTION" &&
    typeof security.expirationDate === "string" &&
    security.expirationDate.length > 0 &&
    security.expirationDate < day
  );
}

/**
 * Whether a held position is an option past its expiry that nothing has closed
 * yet: "Expired, still open" (`docs/specs/stock-options.md` section 7). Read
 * only; nothing writes a row because of it (SO-5). `today` is the person's own
 * day (`userTodayYMD`).
 */
export function isExpiredOpenOption(
  security: ExpiringSecurity | null | undefined,
  quantity: number | string | null | undefined,
  today: string,
): boolean {
  return (
    isOptionPastExpiry(security, today) &&
    Math.abs(Number(quantity) || 0) > HOLDING_QUANTITY_EPSILON
  );
}

/** The ledger fields the position derivation reads. */
export interface PositionLedgerRow {
  readonly id: string;
  readonly action: InvestmentAction | string;
  readonly quantity: number | string | null;
  readonly transactionDate: string;
  readonly createdAt: Date | string;
}

/**
 * Where a row that reads the position before it sits in replay order
 * (`INVESTMENT_REPLAY_ORDER`): an `EXPIRATION`, or an `ADJUST_COST_BASIS`.
 */
export interface ExpiryReplayPlace {
  readonly transactionDate: string;
  /** Absent for a row not yet written: it is created after every row of its date. */
  readonly createdAt?: Date | string | null;
  /** Absent for a row not yet written. */
  readonly id?: string | null;
}

function instant(value: Date | string): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

/** Whether `row` is read before `place` in `INVESTMENT_REPLAY_ORDER`. */
export function precedes(
  row: Pick<PositionLedgerRow, "id" | "transactionDate" | "createdAt">,
  place: ExpiryReplayPlace,
): boolean {
  if (row.transactionDate !== place.transactionDate) {
    return row.transactionDate < place.transactionDate;
  }
  if (place.createdAt === undefined || place.createdAt === null) return true;
  const a = instant(row.createdAt);
  const b = instant(place.createdAt);
  if (a !== b) return a < b;
  return place.id ? row.id < place.id : true;
}

/**
 * The position an `EXPIRATION` at `place` closes: the share-moving rows of one
 * account and security read before it in replay order, folded through
 * `applyActionToQuantity`. A new row is created after every row of its date,
 * so for it this is the position after every row on or before its date. The
 * row itself (`place.id`) is never counted. `rows` are the non-VOID rows of
 * the account and security.
 */
export function positionBeforeExpiry(
  rows: readonly PositionLedgerRow[],
  place: ExpiryReplayPlace,
): number {
  let position = 0;
  for (const row of rows) {
    if (place.id && row.id === place.id) continue;
    if (!SHARE_MOVING_ACTIONS.includes(row.action as InvestmentAction)) {
      continue;
    }
    if (!precedes(row, place)) continue;
    position = applyActionToQuantity(
      position,
      row.action,
      Number(row.quantity) || 0,
    );
  }
  return position;
}

/** The quantity column's decimals, `NUMERIC(20, 8)`. */
const QUANTITY_DECIMALS = 8;

/** The units an `EXPIRATION` stores for a position: its absolute size at the quantity column's scale. */
export function expiryUnitsFor(position: number): number {
  return roundToDecimals(Math.abs(position), QUANTITY_DECIMALS);
}
