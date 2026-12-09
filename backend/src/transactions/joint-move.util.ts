import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { Transaction } from "./entities/transaction.entity";
import { CreateTransactionDto } from "./dto/create-transaction.dto";
import { UpdateTransactionDto } from "./dto/update-transaction.dto";

/**
 * Moving one of the caller's own rows into a joint account (issue #2954).
 *
 * A joint row belongs to the account owner (joint-accounts spec, invariant 1),
 * so the move is a new row on the owner's ledger plus the removal of the
 * caller's original, in one transaction. These helpers hold the two decisions
 * that are not the joint create's or the delete's own: what the new row is
 * made of, and which parts of the original cannot travel with it.
 */

/** The request's value for `key` when it names one, else the row's own. */
function requestOrRow<K extends keyof UpdateTransactionDto & keyof Transaction>(
  dto: UpdateTransactionDto,
  row: Transaction,
  key: K,
): UpdateTransactionDto[K] | Transaction[K] {
  return key in dto ? dto[key] : row[key];
}

/** `null` and `undefined` as `undefined`: an optional create field left unset. */
function orUnset<T>(value: T | null | undefined): T | undefined {
  return value ?? undefined;
}

/**
 * The create body for the moved row: the edit's fields over the original's,
 * in the target account. Tags, splits and the external id never travel: tags
 * are the caller's (refused before this runs), a split is refused, and an
 * external id names a row in the account its create wrote it to.
 *
 * Payee and category ids are taken as given. They must be the OWNER's, which
 * the owner-scoped create checks inside its transaction; the caller's own ids
 * are refused there, never carried onto the owner's row.
 */
export function movedRowCreateDto(
  row: Transaction,
  dto: UpdateTransactionDto,
  targetAccountId: string,
): CreateTransactionDto {
  const amount = requestOrRow(dto, row, "amount");
  const originalAmount = requestOrRow(dto, row, "originalAmount");
  return {
    accountId: targetAccountId,
    transactionDate:
      dto.transactionDate ?? String(row.transactionDate).slice(0, 10),
    amount: Number(amount),
    currencyCode: dto.currencyCode ?? row.currencyCode,
    payeeId: orUnset(requestOrRow(dto, row, "payeeId")),
    payeeName: orUnset(requestOrRow(dto, row, "payeeName")),
    categoryId: orUnset(requestOrRow(dto, row, "categoryId")),
    exchangeRate: orUnset(requestOrRow(dto, row, "exchangeRate")),
    originalAmount:
      originalAmount === null || originalAmount === undefined
        ? null
        : Number(originalAmount),
    originalCurrencyCode:
      requestOrRow(dto, row, "originalCurrencyCode") ?? null,
    description: orUnset(requestOrRow(dto, row, "description")),
    referenceNumber: orUnset(requestOrRow(dto, row, "referenceNumber")),
    status: orUnset(requestOrRow(dto, row, "status")),
  };
}

/**
 * Refuse a move that would take something of the caller's onto the owner's
 * row, or silently drop it: the row's tags (per-user), its attachments (no
 * grantee attachments on joint rows) or a warranty linked to it (the link
 * would be cleared by the delete). Read inside the move's transaction, under
 * the original's row lock, so a tag added meanwhile is seen.
 */
export async function assertNothingLeftBehind(
  m: EntityManager,
  transactionId: string,
  requestTagIds: readonly string[] | undefined,
): Promise<void> {
  const rows: {
    has_tags: boolean;
    has_attachments: boolean;
    has_warranty: boolean;
  }[] = await m.query(
    `SELECT EXISTS (SELECT 1 FROM transaction_tags
                     WHERE transaction_id = $1) AS has_tags,
            EXISTS (SELECT 1 FROM transaction_attachments
                     WHERE transaction_id = $1) AS has_attachments,
            EXISTS (SELECT 1 FROM warranties
                     WHERE transaction_id = $1) AS has_warranty`,
    [transactionId],
  );
  const found = rows[0];
  if (found?.has_tags || (requestTagIds?.length ?? 0) > 0) {
    throw new BadRequestException(
      tr(
        "errors.transactions.jointMoveHasTags",
        "Tags are personal, so a transaction with tags cannot be moved into a shared account. Remove its tags first, then move it.",
      ),
    );
  }
  if (found?.has_attachments) {
    throw new BadRequestException(
      tr(
        "errors.transactions.jointMoveHasAttachments",
        "A transaction with attachments cannot be moved into a shared account. Remove its attachments first, then move it.",
      ),
    );
  }
  if (found?.has_warranty) {
    throw new BadRequestException(
      tr(
        "errors.transactions.jointMoveHasWarranty",
        "This transaction is linked to a warranty, so it cannot be moved into a shared account. Unlink the warranty first, then move it.",
      ),
    );
  }
}
