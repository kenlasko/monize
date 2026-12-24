import { EntityManager } from "typeorm";

/**
 * The account a trade embedded in a split settles in: its split's own, which
 * may be any account that pays for a trade and need not be the cash half linked
 * to the row's brokerage (`docs/specs/money-investment-activities.md` section
 * 6). `investment_transactions` names it nowhere but through the split, so
 * every reader of a row's settlement currency asks here, or joins
 * {@link SPLIT_PARENT_JOINS}, before it reads the funding account.
 */
export interface SplitParentAccount {
  id: string;
  currencyCode: string;
}

/** The splits' accounts, keyed by split id. */
export async function loadSplitParentAccounts(
  m: EntityManager,
  userId: string,
  splitIds: Iterable<string | null | undefined>,
): Promise<Map<string, SplitParentAccount>> {
  const ids = [...new Set([...splitIds].filter((id): id is string => !!id))];
  if (ids.length === 0) return new Map();
  // includes VOID: where a row's cash settles does not depend on its status.
  const rows: {
    split_id: string;
    account_id: string;
    currency_code: string;
  }[] = await m.query(
    `SELECT ts.id AS split_id, a.id AS account_id, a.currency_code
         FROM transaction_splits ts
         JOIN transactions t ON t.id = ts.transaction_id
         JOIN accounts a ON a.id = t.account_id
        WHERE ts.id = ANY($1::uuid[]) AND t.user_id = $2`,
    [ids, userId],
  );
  return new Map(
    rows.map((row) => [
      row.split_id,
      { id: row.account_id, currencyCode: row.currency_code },
    ]),
  );
}

/** Stamp each embedded row's `splitParentAccount`; the others keep none. */
export async function attachSplitParentAccounts<
  T extends {
    transactionSplitId?: string | null;
    splitParentAccount?: SplitParentAccount | null;
  },
>(m: EntityManager, userId: string, rows: readonly T[]): Promise<void> {
  const parents = await loadSplitParentAccounts(
    m,
    userId,
    rows.map((row) => row.transactionSplitId),
  );
  if (parents.size === 0) return;
  for (const row of rows) {
    if (row.transactionSplitId) {
      row.splitParentAccount = parents.get(row.transactionSplitId) ?? null;
    }
  }
}

/**
 * The split parent's account of a row aliased `it`, as `split_parent`, for a
 * query that reads the settlement currency in SQL. Each join matches one row.
 */
export const SPLIT_PARENT_JOINS = `
           LEFT JOIN transaction_splits it_split
             ON it_split.id = it.transaction_split_id
           LEFT JOIN transactions it_split_tx
             ON it_split_tx.id = it_split.transaction_id
           LEFT JOIN accounts split_parent
             ON split_parent.id = it_split_tx.account_id`;
