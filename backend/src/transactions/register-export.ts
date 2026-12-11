import {
  maskTransactionsAgainst,
  payloadHasCrossOwnerTransfer,
} from "../delegation/transfer-mask.util";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";

interface NamedRef {
  name: string;
}

/** A category keeps its id so the file can name the full "Parent: Child". */
interface CategoryRef extends NamedRef {
  id: string;
}

/**
 * One register row as the Transactions page's CSV export reads it: only the
 * columns the file is built from, so a whole filtered register fits in one
 * response. A full row carries every eager relation (the account entity with
 * its balance, the linked leg and its account), which for a ledger of tens of
 * thousands of rows is far larger than the file it becomes.
 *
 * The field names and nesting are the full row's, so the client builds the
 * file from either shape with the same code.
 */
export interface TransactionExportRow {
  id: string;
  transactionDate: string;
  /** The stored NUMERIC, serialized as the full row serializes it. */
  amount: number;
  currencyCode: string;
  status: TransactionStatus;
  description: string | null;
  payeeName: string | null;
  isSplit: boolean;
  isTransfer: boolean;
  account: NamedRef | null;
  payee: NamedRef | null;
  category: CategoryRef | null;
  tags: NamedRef[];
  linkedTransaction: { account: NamedRef | null } | null;
  splits: {
    amount: number;
    category: CategoryRef | null;
    transferAccount: NamedRef | null;
  }[];
}

function namedRef(
  entity: { name: string } | null | undefined,
): NamedRef | null {
  return entity ? { name: entity.name } : null;
}

function categoryRef(
  entity: { id: string; name: string } | null | undefined,
): CategoryRef | null {
  return entity ? { id: entity.id, name: entity.name } : null;
}

export function toTransactionExportRow(tx: Transaction): TransactionExportRow {
  return {
    id: tx.id,
    transactionDate: tx.transactionDate,
    amount: tx.amount,
    currencyCode: tx.currencyCode,
    status: tx.status,
    description: tx.description ?? null,
    payeeName: tx.payeeName ?? null,
    isSplit: tx.isSplit,
    isTransfer: tx.isTransfer,
    account: namedRef(tx.account),
    payee: namedRef(tx.payee),
    category: categoryRef(tx.category),
    tags: (tx.tags ?? []).map((tag) => ({ name: tag.name })),
    linkedTransaction: tx.linkedTransaction
      ? { account: namedRef(tx.linkedTransaction.account) }
      : null,
    splits: (tx.splits ?? []).map((split) => ({
      amount: split.amount,
      category: categoryRef(split.category),
      transferAccount: namedRef(split.transferAccount),
    })),
  };
}

/**
 * Every row of a filtered register, masked and projected for the file.
 *
 * The Transactions page used to walk `GET /transactions` itself, 50 rows a
 * request, so a 26,000-row ledger took 520 requests and ran into the global
 * 100-a-minute throttle (issue #2198). The server then walked the paged
 * register on its behalf, which re-counted the listing, re-seeded a running
 * balance and re-attached reporting rates for every 200-row page, none of
 * which the file uses, and let a write between two pages shift an OFFSET.
 * `fetchRows` is one read of the register's own query
 * (`TransactionsService.findRegisterExportRows`): the filters, the delegate
 * and joint scope and the order are the ones the register shows, in one
 * statement, so the file is one snapshot.
 *
 * The projection drops the fields the transfer mask keys on, so the mask runs
 * here, on the full rows, before projecting: the HTTP interceptor would find
 * nothing left to mask. The readable set is fetched at most once.
 */
export async function collectRegisterExportRows(deps: {
  fetchRows: () => Promise<Transaction[]>;
  readableAccountIds: () => Promise<Set<string>>;
  isActing: boolean;
}): Promise<TransactionExportRow[]> {
  const rows = await deps.fetchRows();
  if (rows.length === 0) return [];
  if (deps.isActing || payloadHasCrossOwnerTransfer(rows)) {
    maskTransactionsAgainst(await deps.readableAccountIds(), rows);
  }
  return rows.map(toTransactionExportRow);
}
