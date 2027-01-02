import {
  allowedDuplicateActions,
  mergeMovesDate,
  type DuplicateCandidate,
} from "../import-preview/possible-duplicates";
import {
  deletionBalanceEffect,
  type DeletableRow,
} from "../common/deletion-balance.util";
import { sumMoney } from "../common/round.util";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import { BANK_SYNC_MONEY_DECIMALS } from "./bank-sync.constants";
import type { BankSyncBalanceEffects } from "./bank-sync.types";

/** The parts of a preview row its effect on the balance depends on. */
export interface BalanceEffectRow {
  amount: string | null;
  transactionDate: string | null;
}

/**
 * What a transaction adds to its account's current balance: the delete path's
 * rule, read the other way. A VOID or a later-dated row adds nothing
 * (`recalculateCurrentBalance`).
 */
function contribution(row: DeletableRow): number {
  return sumMoney(
    [0, -deletionBalanceEffect(row).delta],
    BANK_SYNC_MONEY_DECIMALS,
  );
}

const decimal = (value: number): string =>
  value.toFixed(BANK_SYNC_MONEY_DECIMALS);

/**
 * What each decision about a bank row moves the account's balance by (spec
 * section 7a), so the preview can follow the person's choices without working
 * the rule out a second time. Null for a row without an amount and a date,
 * which the sync does not write.
 *
 * The amount is the bank's: a rule moves no amount of the row it changes
 * (INV-RULE-001), and a transfer it makes posts the other leg elsewhere.
 */
export function bankRowBalanceEffects(
  row: BalanceEffectRow,
  existing?: DuplicateCandidate,
): BankSyncBalanceEffects | null {
  const { amount, transactionDate } = row;
  if (amount === null || transactionDate === null) return null;
  const imported = contribution({
    amount,
    transactionDate,
    status: TransactionStatus.CLEARED,
  });
  if (existing === undefined) return { import: decimal(imported) };

  const actions = allowedDuplicateActions(existing);
  const before = contribution(existing);
  const effects: BankSyncBalanceEffects = { import: decimal(imported) };
  if (actions.includes("merge")) {
    // The row a merge leaves: Cleared, on the bank's date where it moves.
    const merged = contribution({
      amount: existing.amount,
      transactionDate: mergeMovesDate(existing)
        ? transactionDate
        : existing.transactionDate,
      status: TransactionStatus.CLEARED,
    });
    effects.merge = decimal(
      sumMoney([merged, -before], BANK_SYNC_MONEY_DECIMALS),
    );
  }
  if (actions.includes("replace")) {
    effects.replace = decimal(
      sumMoney([imported, -before], BANK_SYNC_MONEY_DECIMALS),
    );
  }
  return effects;
}
