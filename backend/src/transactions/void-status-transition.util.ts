import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import { TransactionSplit } from "./entities/transaction-split.entity";
import { isTransactionInFuture } from "../common/date-utils";
import { roundMoney } from "../common/round.util";
import { tr } from "../i18n/translate";
import { lockTransactionRow, LockedTransactionRow } from "../common/db/locks";
import { assertReconciledRowsMutable } from "./reconciled-lock.util";

/**
 * The two obligations every path that moves a single row across the VOID
 * boundary shares, written once because they were closed on the transfer-edit,
 * bulk and split routes while the dedicated status endpoint
 * (`PATCH /transactions/:id/status`) and the generic row update
 * (`PATCH /transactions/:id`) stayed open -- the least-guarded entry point into
 * exactly the states those routes refuse (recheck of P5-001 scenario B and
 * FR-002).
 *
 * 1. A split-transfer counterpart leg cannot cross the boundary alone: the
 *    parent's split row and total would still record money that left the
 *    source and never arrived. Refuse and point at the parent, which already
 *    has a propagation path.
 * 2. A mirror transfer leg shares the movement of money, so the counterpart
 *    crosses with it and its balance is adjusted by its OWN contribution --
 *    read under the same lock every other balance delta is derived under. A
 *    counterpart that does not lock (a cross-owner leg in another tenant's
 *    scope) is left alone: inclusion is per ledger there, decided per row.
 */

/** The balance-writing surface of AccountsService these helpers need. */
export interface VoidTransitionBalanceWriter {
  updateBalance(accountId: string, amount: number): Promise<unknown>;
  recalculateCurrentBalance(
    userId: string,
    accountId: string,
  ): Promise<unknown>;
}

/**
 * Whether an investment transaction owns this row as its cash leg. Raw EXISTS
 * rather than the InvestmentTransaction repository: this util belongs to the
 * transactions module and only asks whether an owner exists.
 */
export async function isInvestmentCashLeg(
  m: EntityManager,
  transactionId: string,
): Promise<boolean> {
  const rows: { id: string }[] = await m.query(
    // includes VOID rows: records read -- ownership, not effect.
    `SELECT id FROM investment_transactions WHERE transaction_id = $1 LIMIT 1`,
    [transactionId],
  );
  return rows.length > 0;
}

/** Refuse an edit or delete of an investment cash leg; the trade owns it. */
export function investmentCashLegLockedError(): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.transactions.investmentCashLegLocked",
      "This transaction is the cash side of an investment transaction. Change or delete the investment transaction instead, so both sides change together.",
    ),
  );
}

/**
 * Refuse when any of these rows is an investment's cash leg. The one check
 * every write that would change or remove such a row asks, and the one its
 * preview asks, so the two cannot disagree. Absent ids are skipped.
 */
export async function assertNoInvestmentCashLeg(
  m: EntityManager,
  transactionIds: readonly (string | null | undefined)[],
): Promise<void> {
  for (const id of transactionIds) {
    if (id && (await isInvestmentCashLeg(m, id))) {
      throw investmentCashLegLockedError();
    }
  }
}

/**
 * Refuse a write of an investment transaction whose cash leg carries split
 * lines. The split routes refuse a cash leg now, but one split before they
 * did can still exist, and every write of its trade would mishandle it: a
 * delete strands each transfer line's leg, an edit re-totals the leg under
 * lines that no longer add up, and the VOID mirror skips a split parent. The
 * repair is the register edit with an empty split array, which removes the
 * lines and their legs and keeps the leg's amount. Asked by the trade's
 * commits and by its previews, so the two cannot disagree. Absent ids are
 * skipped.
 */
export async function assertInvestmentCashLegsNotSplit(
  m: EntityManager,
  cashTransactionIds: readonly (string | null | undefined)[],
): Promise<void> {
  const ids = cashTransactionIds.filter((id): id is string => !!id);
  if (ids.length === 0) return;
  // Every split leg, in the order the caller named them: a write touching
  // two (a transfer between two investment accounts) is refused once, with
  // both, so the person un-splits them together instead of retrying twice.
  const split: { id: string }[] = await m.query(
    `SELECT id FROM transactions WHERE id = ANY($1) AND is_split = true
      ORDER BY array_position($1::uuid[], id)`,
    [ids],
  );
  if (split.length > 0) {
    // The code and the legs' ids let a surface offer the un-split action
    // (TransactionsService.unsplitInvestmentCashLeg) where the refusal shows.
    // cashTransactionId stays the first, for a client reading only it.
    throw new BadRequestException({
      message: tr(
        "errors.transactions.investmentCashLegSplit",
        "The cash side of this investment transaction is split into lines, which a cash side cannot be. Un-split its cash transaction first (the Un-split action, or an update of that transaction with an empty list of splits), then change or delete the investment transaction.",
      ),
      errorCode: INVESTMENT_CASH_LEG_SPLIT,
      cashTransactionId: split[0].id,
      cashTransactionIds: split.map((row) => row.id),
    });
  }
}

/** The `errorCode` of the refusal above, which the app answers with Un-split. */
export const INVESTMENT_CASH_LEG_SPLIT = "INVESTMENT_CASH_LEG_SPLIT";

/**
 * The precondition of the un-split action, asked by its preview and, inside
 * the write's own transaction, by its commit: the row is an investment's cash
 * leg (a split on any other row is edited in the register) and it carries
 * split lines to remove.
 */
export async function assertSplitInvestmentCashLeg(
  m: EntityManager,
  transactionId: string,
  isSplit: boolean,
): Promise<void> {
  if (!(await isInvestmentCashLeg(m, transactionId))) {
    throw new BadRequestException(
      tr(
        "errors.transactions.unsplitNotInvestmentCashLeg",
        "Only the cash side of an investment transaction is un-split this way. Edit the split lines of any other transaction in the register.",
      ),
    );
  }
  if (!isSplit) {
    throw new BadRequestException(
      tr(
        "errors.transactions.unsplitNothingToRemove",
        "This transaction has no split lines to remove.",
      ),
    );
  }
}

/** The row an edit is judged against (the locked row, or the preview's read). */
export interface CashLegFigures {
  readonly amount: number | string;
  readonly accountId: string;
  readonly transactionDate: string;
  readonly status: string | null;
}

/** What an edit would set; an absent field is not a change. */
export interface CashLegFigureEdit {
  readonly amount?: number;
  readonly accountId?: string;
  readonly transactionDate?: string;
  readonly status?: string | null;
  /** The edit puts split lines on the row (`editReplacesSplits`). */
  readonly replacesSplits?: boolean;
}

/**
 * An edit's split array puts lines on the row. An empty array is not one: it
 * takes the lines off, which on a cash leg split before the split routes
 * refused it is the way back to a plain row (the leg keeps its amount, and
 * each transfer line's leg is removed with its balance).
 */
export function editReplacesSplits(
  splits: readonly unknown[] | null | undefined,
): boolean {
  return Array.isArray(splits) && splits.length > 0;
}

/**
 * Whether an edit changes a figure a trade owns on its cash leg: the amount
 * (at `decimals`), the account, the date, the VOID boundary or the split set.
 * A value difference, never a field being present: forms resend every field.
 */
export function editChangesCashLegFigures(
  row: CashLegFigures,
  edit: CashLegFigureEdit,
  decimals: number,
): boolean {
  const crossesVoid =
    edit.status !== undefined &&
    (edit.status === TransactionStatus.VOID) !==
      (row.status === TransactionStatus.VOID);
  const changesAmount =
    edit.amount !== undefined &&
    roundMoney(Number(edit.amount), decimals) !==
      roundMoney(Number(row.amount), decimals);
  const changesAccount =
    edit.accountId !== undefined && edit.accountId !== row.accountId;
  const changesDate =
    edit.transactionDate !== undefined &&
    String(edit.transactionDate).slice(0, 10) !==
      String(row.transactionDate).slice(0, 10);
  return (
    crossesVoid ||
    changesAmount ||
    changesAccount ||
    changesDate ||
    edit.replacesSplits === true
  );
}

/**
 * Refuse a VOID-boundary transition applied to a row that is one half of an
 * event another row owns, on its own. Call inside the write transaction, after
 * establishing the transition actually crosses the boundary. Two cases:
 *
 * - a split-transfer counterpart leg (the parent's split row and total would
 *   still record money that left the source and never arrived);
 * - the linked cash leg of an investment transaction (the trade's shares would
 *   stay counted while its cash claims not to have moved). The investment row
 *   owns the pair's VOID boundary and has its own propagation path
 *   (InvestmentTransactionsService.updateStatus).
 *
 * Reconciliation-state changes never reach this check -- those stay per-ledger.
 */
export async function assertVoidTransitionAllowedOnRow(
  m: EntityManager,
  transactionId: string,
): Promise<void> {
  const owningSplit = await m.getRepository(TransactionSplit).findOne({
    where: { linkedTransactionId: transactionId },
    select: ["id"],
  });
  if (owningSplit) {
    throw new BadRequestException(
      tr(
        "errors.transactions.splitTransferLegStatusLocked",
        "This transfer is part of a split transaction. Void or restore it by editing the split transaction it belongs to, so both sides change together.",
      ),
    );
  }

  if (await isInvestmentCashLeg(m, transactionId)) {
    throw new BadRequestException(
      tr(
        "errors.transactions.investmentCashLegStatusLocked",
        "This transaction is the cash side of an investment transaction. Void or restore it by changing the investment transaction's status, so both sides change together.",
      ),
    );
  }
}

/**
 * Refuse a VOID-boundary transition whose mirror leg is RECONCILED under the
 * strict lock (INV-RECONCILE-001), before the caller's first write.
 *
 * The request names one leg, but the transition writes the counterpart's
 * status and moves its account's balance, so the counterpart is asked the
 * lock as well -- as the edit form's `updateTransfer`, the transfer delete and
 * the bulk edit already ask both legs (issue #2072). Locks the counterpart the
 * same way `applyVoidTransitionToMirrorLeg` does (re-entrant in this
 * transaction) and skips exactly the rows that helper leaves alone. No undo
 * window: a VOID is never an undo.
 */
export async function assertMirrorLegVoidTransitionMutable(
  m: EntityManager,
  userId: string,
  row: Pick<LockedTransactionRow, "linkedTransactionId">,
  newStatus: TransactionStatus,
): Promise<void> {
  if (!row.linkedTransactionId) return;
  const counterpart = await lockTransactionRow(
    m,
    row.linkedTransactionId,
    userId,
  );
  if (!counterpart || counterpart.isSplit) return;
  const isVoid = newStatus === TransactionStatus.VOID;
  if ((counterpart.status === TransactionStatus.VOID) === isVoid) return;
  await assertReconciledRowsMutable(m, userId, [counterpart]);
}

/**
 * Carry a VOID-boundary transition from a locked transfer leg onto its mirror
 * leg, adjusting the mirror's balance by its own amount. Returns the accounts
 * whose balances moved, for the caller's post-commit invalidation.
 *
 * No-op for non-transfer rows, for a counterpart that does not lock under this
 * user (cross-owner: per-ledger inclusion), for a linked row that is a split
 * PARENT (that pairing is governed by the split propagation path), and for a
 * counterpart already on the target side of the boundary.
 *
 * Only VOID-ness is shared (INV-TRANSFER-001): entering VOID writes VOID onto
 * the counterpart, but leaving it writes UNRECONCILED, never the status
 * chosen for the leg the user opened -- CLEARED/RECONCILED are per-ledger and
 * copying one across removed the counterpart's account from reconciliation
 * candidates it was never checked against, with no reconciled date behind it.
 *
 * The counterpart is asked the strict reconciled lock (INV-RECONCILE-001)
 * under its locked status before it is written, so a RECONCILED counterpart
 * refuses the whole transition and the caller's transaction rolls back (issue
 * #2072). A caller that writes before reaching here asks
 * `assertMirrorLegVoidTransitionMutable` first, so the refusal precedes its
 * own write too.
 */
export async function applyVoidTransitionToMirrorLeg(
  m: EntityManager,
  accounts: VoidTransitionBalanceWriter,
  userId: string,
  row: Pick<LockedTransactionRow, "linkedTransactionId">,
  newStatus: TransactionStatus,
): Promise<string[]> {
  if (!row.linkedTransactionId) return [];

  const counterpart = await lockTransactionRow(
    m,
    row.linkedTransactionId,
    userId,
  );
  if (!counterpart || counterpart.isSplit) return [];

  const isVoid = newStatus === TransactionStatus.VOID;
  const counterpartWasVoid = counterpart.status === TransactionStatus.VOID;
  if (counterpartWasVoid === isVoid) return [];

  await assertReconciledRowsMutable(m, userId, [counterpart]);

  await m.update(
    Transaction,
    counterpart.id,
    isVoid
      ? { status: TransactionStatus.VOID }
      : { status: TransactionStatus.UNRECONCILED, reconciledDate: null },
  );
  if (isTransactionInFuture(counterpart.transactionDate)) {
    await accounts.recalculateCurrentBalance(userId, counterpart.accountId);
  } else {
    await accounts.updateBalance(
      counterpart.accountId,
      isVoid ? -counterpart.amount : counterpart.amount,
    );
  }
  return [counterpart.accountId];
}
