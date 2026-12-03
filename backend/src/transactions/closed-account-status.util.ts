import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";

/** The refusal every status write gives a row in a closed account (issue #2681). */
export function closedAccountStatusError(): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.transactions.statusClosedAccount",
      "Cannot change the status of a transaction in a closed account. Reopen the account first.",
    ),
  );
}

/**
 * Refuse a status change on a row whose account is closed.
 *
 * A closed account's register is settled history: its balance is final and
 * its rows' statuses are part of that record. Only a VOID crossing moves a
 * balance, and `updateBalance`'s `openOnly` predicate already refuses that
 * one; a cleared or reconciled toggle moves nothing, so without this check
 * the register's status cell could rewrite a closed account's rows freely.
 *
 * Called inside the write's transaction, after the row lock and before any
 * write, so a refused change has written nothing. Callers:
 * `applyStatusTransition` (status, cleared, reconcile, unreconcile),
 * `bulkReconcile`, the bulk update, `TransactionsService.update`, the
 * transfer edits, and `InvestmentTransactionsService.updateStatus` / `update`
 * (including the security-transfer pair). A new route that writes a status
 * calls it too.
 */
export async function assertStatusChangeAccountsOpen(
  manager: EntityManager,
  accountIds: ReadonlyArray<string | null | undefined>,
): Promise<void> {
  const ids = [
    ...new Set(accountIds.filter((id): id is string => Boolean(id))),
  ];
  if (ids.length === 0) return;
  const closed: unknown[] = await manager.query(
    `SELECT 1 FROM accounts WHERE id = ANY($1::uuid[]) AND is_closed = true
      LIMIT 1`,
    [ids],
  );
  if (closed.length > 0) throw closedAccountStatusError();
}
