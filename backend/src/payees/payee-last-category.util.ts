import { EntityManager } from "typeorm";
import { Transaction } from "../transactions/entities/transaction.entity";
import { applyRegisterOrder } from "../transactions/register-order";
import { restrictToAccountScope } from "../delegation/delegate-account-scope.util";

/**
 * The category the payee's newest categorized ordinary row carries, or `null`
 * when it has none (issue #2615).
 *
 * The transaction form offers it for a payee without a default category, so
 * it answers only from rows of the kind the form is filling in: transfer legs,
 * split parents and their lines, and void rows are skipped. An ordinary row
 * never holds a Transfer category (the database refuses one, INV-CATEGORY-001,
 * including through a later type change), so the answer always fits.
 * "Newest" is the register's own order (`applyRegisterOrder`), so the row the
 * reader sees at the top of the payee's register is the one that answers.
 *
 * `accountScope` narrows the rows to an acting delegate's READ grants, as the
 * payee detail page does; `undefined` means the whole ledger.
 */
export async function findLastUsedCategoryId(
  m: EntityManager,
  userId: string,
  payeeId: string,
  accountScope: readonly string[] | undefined,
): Promise<string | null> {
  const qb = restrictToAccountScope(
    m
      .createQueryBuilder(Transaction, "t")
      .select("t.category_id", "categoryId")
      .where("t.user_id = :userId", { userId })
      .andWhere("t.payee_id = :payeeId", { payeeId })
      .andWhere("t.category_id IS NOT NULL")
      .andWhere("(t.status IS NULL OR t.status <> 'VOID')")
      .andWhere("t.parent_transaction_id IS NULL")
      .andWhere("t.is_split = false")
      .andWhere("t.is_transfer = false"),
    "t.account_id",
    accountScope,
  );
  const row = await applyRegisterOrder(qb, "t", "DESC")
    .limit(1)
    .getRawOne<{ categoryId: string }>();
  return row?.categoryId ?? null;
}
