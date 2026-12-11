import { createHash } from "node:crypto";
import { EntityManager } from "typeorm";
import { chunk } from "../../mny/writers/chunk";

/**
 * The Monize side of a synced group, read from the database (sync spec 4.5):
 * one function reads it both when a group is written and when it is
 * classified, never from the mapped model. Numerics and dates are read as text
 * so the fingerprint never passes through a float or the DATE parser.
 *
 * Not fingerprinted: running balances, `updated_at`, attachment links and
 * `payee_name` (a payee rename rewrites it on every row the payee holds;
 * `payee_id` already says which payee the row has).
 */

/** Ids per query: an `= ANY($1)` over a first import's every row. */
const READ_CHUNK = 5000;

export interface KmySyncDbSplit {
  readonly id: string;
  readonly kind: string;
  readonly categoryId: string | null;
  readonly transferAccountId: string | null;
  readonly linkedTransactionId: string | null;
  readonly amount: string;
  readonly memo: string | null;
  readonly tagIds: readonly string[];
}

export interface KmySyncDbRow {
  readonly id: string;
  readonly accountId: string;
  readonly transactionDate: string;
  readonly amount: string;
  readonly currencyCode: string;
  readonly exchangeRate: string | null;
  readonly status: string | null;
  readonly reconciledDate: string | null;
  readonly payeeId: string | null;
  readonly payeeName: string | null;
  readonly categoryId: string | null;
  readonly description: string | null;
  readonly referenceNumber: string | null;
  readonly isTransfer: boolean;
  readonly linkedTransactionId: string | null;
  readonly tagIds: readonly string[];
  /** In id order. */
  readonly splits: readonly KmySyncDbSplit[];
}

export interface KmySyncDbInvestmentRow {
  readonly id: string;
  readonly accountId: string;
  readonly action: string;
  readonly transactionDate: string;
  readonly securityId: string | null;
  readonly quantity: string | null;
  readonly price: string | null;
  readonly commission: string | null;
  readonly totalAmount: string | null;
  readonly description: string | null;
  readonly transactionId: string | null;
}

/** A group's rows as they are in the database, each list in id order. */
export interface KmySyncDbGroup {
  readonly transactions: readonly KmySyncDbRow[];
  readonly investments: readonly KmySyncDbInvestmentRow[];
}

export interface KmySyncRowIds {
  readonly transactionIds: readonly string[];
  readonly investmentIds: readonly string[];
}

export interface KmySyncDbRows {
  readonly transactions: ReadonlyMap<string, KmySyncDbRow>;
  readonly investments: ReadonlyMap<string, KmySyncDbInvestmentRow>;
}

interface RawTransaction {
  id: string;
  account_id: string;
  transaction_date: string;
  amount: string;
  currency_code: string;
  exchange_rate: string | null;
  status: string | null;
  reconciled_date: string | null;
  payee_id: string | null;
  payee_name: string | null;
  category_id: string | null;
  description: string | null;
  reference_number: string | null;
  is_transfer: boolean | null;
  linked_transaction_id: string | null;
}

interface RawSplit {
  id: string;
  transaction_id: string;
  kind: string;
  category_id: string | null;
  transfer_account_id: string | null;
  linked_transaction_id: string | null;
  amount: string;
  memo: string | null;
}

interface RawTag {
  row_id: string;
  tag_id: string;
}

interface RawInvestment {
  id: string;
  account_id: string;
  action: string;
  transaction_date: string;
  security_id: string | null;
  quantity: string | null;
  price: string | null;
  commission: string | null;
  total_amount: string | null;
  description: string | null;
  transaction_id: string | null;
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function tagsByRow(rows: readonly RawTag[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const row of rows) {
    const list = result.get(row.row_id) ?? [];
    list.push(row.tag_id);
    result.set(row.row_id, list);
  }
  for (const list of result.values()) {
    list.sort();
  }
  return result;
}

/**
 * Reads the rows (with their split children and tags) and investment rows
 * named, in id order. A row that is gone is simply absent.
 */
export async function readKmySyncRows(
  manager: EntityManager,
  ids: KmySyncRowIds,
): Promise<KmySyncDbRows> {
  const transactions = new Map<string, KmySyncDbRow>();
  const investments = new Map<string, KmySyncDbInvestmentRow>();

  for (const batch of chunk([...new Set(ids.transactionIds)], READ_CHUNK)) {
    const rows = (await manager.query(
      `SELECT id, account_id, TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date,
              amount::text AS amount, currency_code, exchange_rate::text AS exchange_rate,
              status, TO_CHAR(reconciled_date, 'YYYY-MM-DD') AS reconciled_date,
              payee_id, payee_name, category_id, description, reference_number,
              is_transfer, linked_transaction_id
         FROM transactions
        WHERE id = ANY($1)`,
      [batch],
    )) as RawTransaction[];
    const splits = (await manager.query(
      `SELECT id, transaction_id, kind, category_id, transfer_account_id,
              linked_transaction_id, amount::text AS amount, memo
         FROM transaction_splits
        WHERE transaction_id = ANY($1)`,
      [batch],
    )) as RawSplit[];
    const rowTags = tagsByRow(
      (await manager.query(
        `SELECT transaction_id AS row_id, tag_id
           FROM transaction_tags WHERE transaction_id = ANY($1)`,
        [batch],
      )) as RawTag[],
    );
    const splitTags = tagsByRow(
      splits.length === 0
        ? []
        : ((await manager.query(
            `SELECT transaction_split_id AS row_id, tag_id
               FROM transaction_split_tags WHERE transaction_split_id = ANY($1)`,
            [splits.map((split) => split.id)],
          )) as RawTag[]),
    );
    const splitsByRow = new Map<string, KmySyncDbSplit[]>();
    for (const split of [...splits].sort(byId)) {
      const list = splitsByRow.get(split.transaction_id) ?? [];
      list.push({
        id: split.id,
        kind: split.kind,
        categoryId: split.category_id,
        transferAccountId: split.transfer_account_id,
        linkedTransactionId: split.linked_transaction_id,
        amount: split.amount,
        memo: split.memo,
        tagIds: splitTags.get(split.id) ?? [],
      });
      splitsByRow.set(split.transaction_id, list);
    }
    for (const row of rows) {
      transactions.set(row.id, {
        id: row.id,
        accountId: row.account_id,
        transactionDate: row.transaction_date,
        amount: row.amount,
        currencyCode: row.currency_code,
        exchangeRate: row.exchange_rate,
        status: row.status,
        reconciledDate: row.reconciled_date,
        payeeId: row.payee_id,
        payeeName: row.payee_name,
        categoryId: row.category_id,
        description: row.description,
        referenceNumber: row.reference_number,
        isTransfer: row.is_transfer === true,
        linkedTransactionId: row.linked_transaction_id,
        tagIds: rowTags.get(row.id) ?? [],
        splits: splitsByRow.get(row.id) ?? [],
      });
    }
  }

  for (const batch of chunk([...new Set(ids.investmentIds)], READ_CHUNK)) {
    // includes VOID: a record read -- the group's rows, whatever their status.
    const rows = (await manager.query(
      `SELECT id, account_id, action, TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date,
              security_id, quantity::text AS quantity, price::text AS price,
              commission::text AS commission, total_amount::text AS total_amount,
              description, transaction_id
         FROM investment_transactions
        WHERE id = ANY($1)`,
      [batch],
    )) as RawInvestment[];
    for (const row of rows) {
      investments.set(row.id, {
        id: row.id,
        accountId: row.account_id,
        action: row.action,
        transactionDate: row.transaction_date,
        securityId: row.security_id,
        quantity: row.quantity,
        price: row.price,
        commission: row.commission,
        totalAmount: row.total_amount,
        description: row.description,
        transactionId: row.transaction_id,
      });
    }
  }

  return { transactions, investments };
}

/** The group named by `ids`, from rows `readKmySyncRows` read, in id order. */
export function kmySyncGroupOf(
  rows: KmySyncDbRows,
  ids: KmySyncRowIds,
): KmySyncDbGroup {
  return {
    transactions: ids.transactionIds
      .map((id) => rows.transactions.get(id))
      .filter((row): row is KmySyncDbRow => row !== undefined)
      .sort(byId),
    investments: ids.investmentIds
      .map((id) => rows.investments.get(id))
      .filter((row): row is KmySyncDbInvestmentRow => row !== undefined)
      .sort(byId),
  };
}

/** Version 1 of the fingerprint's canonical form (spec 4.5). */
export function kmySyncFingerprintOf(group: KmySyncDbGroup): string {
  const canonical = JSON.stringify([
    group.transactions.map((row) => [
      row.accountId,
      row.transactionDate,
      row.amount,
      row.currencyCode,
      row.exchangeRate,
      row.status,
      row.reconciledDate,
      row.payeeId,
      row.categoryId,
      row.description,
      row.referenceNumber,
      row.isTransfer,
      row.linkedTransactionId,
      row.tagIds,
      row.splits.map((split) => [
        split.kind,
        split.categoryId,
        split.transferAccountId,
        split.linkedTransactionId,
        split.amount,
        split.memo,
        split.tagIds,
      ]),
    ]),
    group.investments.map((row) => [
      row.accountId,
      row.action,
      row.transactionDate,
      row.securityId,
      row.quantity,
      row.price,
      row.commission,
      row.totalAmount,
      row.description,
      row.transactionId,
    ]),
  ]);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** `fingerprintKmySyncGroup` of the spec: read, then hash, one group. */
export async function fingerprintKmySyncGroup(
  manager: EntityManager,
  ids: KmySyncRowIds,
): Promise<string> {
  return kmySyncFingerprintOf(
    kmySyncGroupOf(await readKmySyncRows(manager, ids), ids),
  );
}
