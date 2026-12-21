import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import {
  applyActionToQuantity,
  orderTransferOutBeforeIn,
} from "../../../securities/investment-replay.util";
import { roundMoney, roundToDecimals } from "../../../common/round.util";
import { MappedInvestmentTransaction } from "../model/mny-import-model";
import { MnyWarning, MnyWarningRow } from "../model/mny-warnings";
import { orderForReplay } from "./replay-order";

/**
 * Money Plus's traded option expiry (`act` 41 / 42), held to what Monize's
 * own `EXPIRATION` stores (`docs/specs/stock-options.md` 7.1,
 * `resolveExpirationWrite`): the quantity is the whole position it closes,
 * and it takes no commission.
 *
 * Money writes its own quantity and a commission on the row. A quantity
 * larger than the position flips its sign in `applyActionToQuantity`, while
 * `expirePosition` clamps at zero, so the share count and the basis would
 * disagree; a commission is a charge no expiry written in Monize can hold.
 * So the quantity becomes the absolute position in that account and security
 * just before the row, in the order the written rows replay (date, journal
 * id, a transfer's out leg ahead of its in leg; VOID rows move nothing), and
 * a commission is dropped and named in an `optionExpiryCommissionDropped`
 * warning. A flat position stores 0, which closes nothing.
 */

/** `investment_transactions.quantity` is `NUMERIC(20, 8)`. */
const QUANTITY_DECIMALS = 8;

export interface ClosedExpiries {
  readonly transactions: MappedInvestmentTransaction[];
  readonly warnings: MnyWarning[];
}

export function closeExpiredPositions(
  transactions: readonly MappedInvestmentTransaction[],
  warningRowFor: (handle: number) => MnyWarningRow | undefined,
): ClosedExpiries {
  const instant = new Date(0);
  const ordered = orderTransferOutBeforeIn(
    orderForReplay(transactions).map((row) => ({
      row,
      transactionDate: row.transactionDate,
      createdAt: instant,
      action: row.action,
    })),
  );
  const positions = new Map<string, number>();
  const rewritten = new Map<string, MappedInvestmentTransaction>();
  const warnings: MnyWarning[] = [];

  for (const { row } of ordered) {
    const key = `${row.accountKey}|${row.securityHandle}`;
    const before = positions.get(key) ?? 0;
    let current = row;
    if (row.action === InvestmentAction.EXPIRATION) {
      current = {
        ...row,
        quantity: roundToDecimals(Math.abs(before), QUANTITY_DECIMALS),
        commission: 0,
      };
      rewritten.set(row.id, current);
      if (row.commission !== 0) {
        const flagged =
          row.handle === null ? undefined : warningRowFor(row.handle);
        warnings.push({
          code: "optionExpiryCommissionDropped",
          subject: `htrn=${row.handle ?? 0}`,
          detail: roundMoney(row.commission).toFixed(2),
          ...(flagged ? { row: flagged } : {}),
        });
      }
    }
    if (current.status === TransactionStatus.VOID) continue;
    positions.set(
      key,
      applyActionToQuantity(before, current.action, current.quantity ?? 0),
    );
  }

  return {
    transactions: transactions.map((row) => rewritten.get(row.id) ?? row),
    warnings,
  };
}
