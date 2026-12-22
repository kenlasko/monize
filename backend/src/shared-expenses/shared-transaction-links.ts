import type { EntityManager, SelectQueryBuilder } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { investmentLinkedTransactionExclusion } from "../common/investment-filter.util";
import { isActingForAnotherUser } from "../common/request-context";
import { linkableTransactionSql } from "../email-receipts/pipeline/linkable-transaction";
import {
  Transaction,
  type TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { requireSharedGroup } from "./shared-db";
import { type SharedError, sharedError } from "./shared-errors";
import { originalCashFlow } from "./shared-projection";
import {
  SHARED_ALLOCATION_SELECT,
  SHARED_ENTRY_SELECT,
  type SharedEntry,
  type StoredAllocation,
} from "./shared-types";

/**
 * Private links between a shared entry and one of the reader's own transactions
 * (docs/future-plans/shared-expense-links.md).
 *
 * A link is a reference: nothing here writes any table but
 * `shared_transaction_links` (SE-013). Every read filters on the reader in the
 * query, because `RLS_MODE` can be off (SE-015).
 */

/** Negative is money paid out, positive is money received, 0 is neither. */
export type CashDirection = -1 | 0 | 1;

export interface SharedTransactionLink {
  id: string;
  groupId: string;
  entryId: string;
  transactionId: string;
}

/** What a register row says about its link. */
export interface RegisterSharedLink {
  id: string;
  groupId: string;
  entryId: string;
  /** `null` when the reader can no longer open the entry; never "not linked". */
  title: string | null;
}

/** The link seen from the transaction, with the entry's own facts. */
export interface TransactionSharedLink extends RegisterSharedLink {
  /** `null` when the reader can no longer open the entry. */
  entry: {
    groupName: string;
    type: SharedEntry["type"];
    state: SharedEntry["state"];
    date: string;
    /** The reader's own signed amount, in `currencyCode`. */
    ownAmount: string;
    currencyCode: string;
  } | null;
}

/** One of the reader's transactions, as the entry side lists it. */
export interface LinkTransactionRow {
  transactionId: string;
  date: string;
  payeeName: string | null;
  description: string | null;
  accountId: string;
  accountName: string;
  amount: number;
  currencyCode: string;
  originalAmount: number | null;
  originalCurrencyCode: string | null;
  status: TransactionStatus;
  isSplit: boolean;
}

// --- Eligibility (design section 5) ---------------------------------------

export interface LinkTransactionFacts {
  isTransfer: boolean;
  isVoid: boolean;
  isInvestment: boolean;
  isSplitLine: boolean;
  isBooked: boolean;
  direction: CashDirection;
}

export interface LinkEntryFacts {
  isReversed: boolean;
  direction: CashDirection;
}

/** Why no entry could take this transaction, or null. */
export function transactionLinkRefusal(
  transaction: LinkTransactionFacts,
): SharedError | null {
  if (transaction.isTransfer) return "linkTransfer";
  if (transaction.isVoid) return "linkVoid";
  if (transaction.isInvestment) return "linkInvestment";
  if (transaction.isSplitLine) return "linkSplitLine";
  if (transaction.isBooked) return "linkBooked";
  if (transaction.direction === 0) return "linkZero";
  return null;
}

/** Why this entry could take none of the reader's transactions, or null. */
export function entryLinkRefusal(entry: LinkEntryFacts): SharedError | null {
  if (entry.isReversed) return "linkReversed";
  if (entry.direction === 0) return "linkNoMoney";
  return null;
}

/**
 * The one decision for "may this transaction be linked to this entry". Every
 * path that writes a link calls it through `linkSharedTransaction`. The
 * candidate queries select with its SQL twins, `linkableToSharedEntrySql` and
 * `ownCashSql`; shared-transaction-links.integration.spec.ts holds the two to
 * the same answer over one set of rows.
 */
export function linkRefusal(
  transaction: LinkTransactionFacts,
  entry: LinkEntryFacts,
): SharedError | null {
  const refusal =
    transactionLinkRefusal(transaction) ?? entryLinkRefusal(entry);
  if (refusal) return refusal;
  if (transaction.direction === entry.direction) return null;
  return entry.direction === -1 ? "linkNeedsPayment" : "linkNeedsDeposit";
}

/** The transaction alias `t` still belongs to a deferred booking. */
function bookedTransactionSql(t: string): string {
  return `(${t}.shared_expense_posting_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM shared_ledger_links ledger
                      WHERE ledger.transaction_id = ${t}.id))`;
}

/** `transactionLinkRefusal(...) === null` as a predicate over the alias `t`. */
export function linkableToSharedEntrySql(t: string): string {
  return `${linkableTransactionSql(t)}
          AND ${t}.parent_transaction_id IS NULL
          AND ${t}.amount <> 0
          AND NOT ${bookedTransactionSql(t)}`;
}

/** `originalCashFlow` as SQL over a `shared_entries` alias and a participant. */
export function ownCashSql(e: string, participantSql: string): string {
  return `(CASE WHEN ${e}.type = 'REPAYMENT' THEN
      CASE WHEN ${e}.from_participant_id = ${participantSql} THEN -${e}.original_amount
           WHEN ${e}.to_participant_id = ${participantSql} THEN ${e}.original_amount
           ELSE 0 END
    ELSE (CASE WHEN ${e}.type = 'EXPENSE' THEN -1 ELSE 1 END) * COALESCE((
      SELECT SUM(own.original_amount) FROM shared_allocations own
       WHERE own.entry_id = ${e}.id AND own.kind = 'CONTRIBUTION'
         AND own.participant_id = ${participantSql}), 0)
    END)::numeric(20,4)`;
}

// --- Loading the two sides ------------------------------------------------

export interface LinkTransaction extends LinkTransactionFacts {
  id: string;
  date: string;
  /** What was entered: the original currency and amount for a foreign row. */
  enteredAmount: string;
  enteredCurrencyCode: string;
}

/**
 * The reader's own transaction, or "not found" for anybody else's. With `lock`
 * it takes the row `FOR KEY SHARE`, so a delete in progress is waited out and
 * reads as gone rather than as a foreign-key error.
 */
export async function requireLinkTransaction(
  m: EntityManager,
  userId: string,
  transactionId: string,
  lock = false,
): Promise<LinkTransaction> {
  const rows = returnedRows<LinkTransaction>(
    await m.query(
      `SELECT t.id, TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date,
              COALESCE(t.is_transfer, false) AS "isTransfer",
              t.status IS NOT DISTINCT FROM 'VOID' AS "isVoid",
              NOT ${investmentLinkedTransactionExclusion("t")} AS "isInvestment",
              t.parent_transaction_id IS NOT NULL AS "isSplitLine",
              ${bookedTransactionSql("t")} AS "isBooked",
              SIGN(t.amount)::int AS direction,
              CASE WHEN t.original_currency_code IS NULL THEN t.amount
                   ELSE COALESCE(t.original_amount, t.amount) END::text AS "enteredAmount",
              COALESCE(t.original_currency_code, t.currency_code) AS "enteredCurrencyCode"
         FROM transactions t
        WHERE t.id = $1 AND t.user_id = $2
        ${lock ? "FOR KEY SHARE OF t" : ""}`,
      [transactionId, userId],
    ),
  );
  return rows[0] ?? sharedError("linkTransaction");
}

export interface LinkEntry extends LinkEntryFacts {
  id: string;
  date: string;
  /** The reader's own signed amount, in `currencyCode`. */
  ownAmount: string;
  currencyCode: string;
}

/** An entry of a group the reader can open, with their own side of it. */
export async function requireLinkEntry(
  m: EntityManager,
  userId: string,
  groupId: string,
  entryId: string,
): Promise<LinkEntry> {
  const group = await requireSharedGroup(m, userId, groupId);
  const entries: SharedEntry[] = await m.query(
    `SELECT ${SHARED_ENTRY_SELECT} FROM shared_entries WHERE id = $1 AND group_id = $2`,
    [entryId, groupId],
  );
  const entry = entries[0] ?? sharedError("notFound");
  const allocations: StoredAllocation[] = await m.query(
    `SELECT ${SHARED_ALLOCATION_SELECT} FROM shared_allocations WHERE entry_id = $1 AND group_id = $2`,
    [entryId, groupId],
  );
  const ownAmount = originalCashFlow(
    { ...entry, allocations },
    group.myParticipantId ?? "",
  );
  return {
    id: entry.id,
    date: entry.date,
    isReversed: entry.state === "REVERSED",
    ownAmount,
    currencyCode: entry.currencyCode,
    direction: Math.sign(Number(ownAmount)) as CashDirection,
  };
}

// --- Writing --------------------------------------------------------------

async function linkOfTransaction(
  m: EntityManager,
  userId: string,
  transactionId: string,
): Promise<RegisterSharedLink | null> {
  return (
    (await readRegisterLinks(m, userId, [transactionId])).get(transactionId) ??
    null
  );
}

/** Refuses because another entry holds the transaction, naming that entry. */
export function refuseTaken(held: RegisterSharedLink): never {
  return held.title === null
    ? sharedError("linkTakenHidden")
    : sharedError("linkTaken", { title: held.title });
}

/**
 * Links the reader's own transaction to an entry, or refuses before writing.
 * The same pair again returns the link that is there, whatever has happened to
 * either record since (design D9).
 *
 * `uq_shared_transaction_links_transaction` decides two simultaneous links: the
 * loser's insert waits for the winner, writes nothing and is told which entry
 * holds the transaction (SE-014). Runs on the caller's manager, so a creation
 * that links commits or rolls back as one.
 */
export async function linkSharedTransaction(
  m: EntityManager,
  userId: string,
  target: { groupId: string; entryId: string },
  transactionId: string,
): Promise<SharedTransactionLink> {
  const { groupId, entryId } = target;
  const entry = await requireLinkEntry(m, userId, groupId, entryId);
  const transaction = await requireLinkTransaction(
    m,
    userId,
    transactionId,
    true,
  );
  const settle = (held: RegisterSharedLink): SharedTransactionLink =>
    held.entryId === entryId
      ? { id: held.id, groupId, entryId, transactionId }
      : refuseTaken(held);

  const held = await linkOfTransaction(m, userId, transactionId);
  if (held) return settle(held);
  const refusal = linkRefusal(transaction, entry);
  if (refusal) sharedError(refusal);

  const written = returnedRows<{ id: string }>(
    await m.query(
      `INSERT INTO shared_transaction_links (user_id, group_id, entry_id, transaction_id)
       SELECT t.user_id, $3, $4, t.id FROM transactions t
        WHERE t.id = $1 AND t.user_id = $2
       ON CONFLICT (transaction_id) DO NOTHING
       RETURNING id`,
      [transactionId, userId, groupId, entryId],
    ),
  );
  if (written[0]) return { id: written[0].id, groupId, entryId, transactionId };
  const winner = await linkOfTransaction(m, userId, transactionId);
  // The winner can itself have been unlinked in between: nothing was written.
  return winner ? settle(winner) : sharedError("stale");
}

/**
 * `linkSharedTransaction` for a caller that knows only the entry: a transaction
 * created from a shared entry (design section 6). An entry in a group the
 * reader cannot open reads as not found, as any other group read does.
 */
export async function linkTransactionToEntry(
  m: EntityManager,
  userId: string,
  entryId: string,
  transactionId: string,
): Promise<SharedTransactionLink> {
  const rows = returnedRows<{ groupId: string }>(
    await m.query(
      `SELECT group_id AS "groupId" FROM shared_entries WHERE id = $1`,
      [entryId],
    ),
  );
  const { groupId } = rows[0] ?? sharedError("notFound");
  return linkSharedTransaction(m, userId, { groupId, entryId }, transactionId);
}

/**
 * Removes the reader's own link; one that is already gone is a success.
 *
 * A second statement runs when the first removed nothing. A replacing import or
 * bank sync deletes the link and writes it back under the same id in one
 * transaction (`carryHeldSharedLink`): a delete that waited for it finds the old
 * row gone and cannot see the new one, which only a later snapshot does.
 */
export async function unlinkSharedTransaction(
  m: EntityManager,
  userId: string,
  linkId: string,
): Promise<void> {
  const remove = async () =>
    returnedRows<{ id: string }>(
      await m.query(
        "DELETE FROM shared_transaction_links WHERE id = $1 AND user_id = $2 RETURNING id",
        [linkId, userId],
      ),
    );
  if ((await remove()).length === 0) await remove();
}

// --- Carrying a link to a replacing row ------------------------------------

/** What `holdSharedLinkOf` read of the replaced row's link. */
export interface HeldSharedLink {
  id: string;
  groupId: string;
  entryId: string;
  /** As PostgreSQL prints it: a `Date` would drop its microseconds. */
  createdAt: string;
}

/**
 * The link of a transaction the caller is about to delete because another row
 * replaces it (a file import's "replace", a bank sync's "delete and import"),
 * or null. Call under the delete's row lock (`TransactionsService.remove`'s
 * `beforeWrite`), beside `holdDeliveriesOf`: that lock keeps a new link out,
 * and this one an unlink, so what is written back is what was there.
 */
export async function holdSharedLinkOf(
  m: EntityManager,
  userId: string,
  transactionId: string,
): Promise<HeldSharedLink | null> {
  const rows = returnedRows<HeldSharedLink>(
    await m.query(
      `SELECT id, group_id AS "groupId", entry_id AS "entryId",
              created_at::text AS "createdAt"
         FROM shared_transaction_links
        WHERE transaction_id = $1 AND user_id = $2
          FOR UPDATE`,
      [transactionId, userId],
    ),
  );
  return rows[0] ?? null;
}

/**
 * Writes a held link back, under its own id, on the row that replaced the one
 * it was read from. Call after the delete, whose cascade removed the old link:
 * the unique index holds one per transaction and the primary key one per id.
 *
 * The pair is not checked again (design D9): a replacement corrects the record
 * of the same payment. A link to a group the reader has since left is not
 * written back, because the policy lets nobody make a link into a group they
 * are not in; the reader could no longer open that entry anyway.
 */
export async function carryHeldSharedLink(
  m: EntityManager,
  userId: string,
  held: HeldSharedLink,
  toTransactionId: string,
): Promise<void> {
  await m.query(
    `INSERT INTO shared_transaction_links
       (id, user_id, group_id, entry_id, transaction_id, created_at)
     SELECT $3, t.user_id, g.id, $5, t.id, $6::timestamptz
       FROM transactions t
       JOIN shared_groups g ON g.id = $4 AND ${readableGroupSql("g", "$2")}
      WHERE t.id = $1 AND t.user_id = $2`,
    [
      toTransactionId,
      userId,
      held.id,
      held.groupId,
      held.entryId,
      held.createdAt,
    ],
  );
}

// --- Reading --------------------------------------------------------------

/** The user behind `userSql` owns the group `g` or is a current member. */
function readableGroupSql(g: string, userSql: string): string {
  return `(${g}.owner_user_id = ${userSql} OR EXISTS (
    SELECT 1 FROM shared_memberships reader WHERE reader.group_id = ${g}.id
      AND reader.user_id = ${userSql} AND reader.revoked_at IS NULL))`;
}

/**
 * The reader's own links among `transactionIds`, one query. Somebody acting for
 * the owner gets none: the link is private to the person, not to the ledger.
 */
export async function readRegisterLinks(
  m: EntityManager,
  userId: string,
  transactionIds: readonly string[],
): Promise<Map<string, RegisterSharedLink>> {
  if (transactionIds.length === 0 || isActingForAnotherUser(userId))
    return new Map();
  const rows = returnedRows<RegisterSharedLink & { transactionId: string }>(
    await m.query(
      `SELECT l.id, l.group_id AS "groupId", l.entry_id AS "entryId",
              l.transaction_id AS "transactionId", e.title
         FROM shared_transaction_links l
         LEFT JOIN shared_groups g
           ON g.id = l.group_id AND ${readableGroupSql("g", "$1")}
         LEFT JOIN shared_entries e ON e.id = l.entry_id AND e.group_id = g.id
        WHERE l.user_id = $1 AND l.transaction_id = ANY($2::uuid[])`,
      [userId, [...transactionIds]],
    ),
  );
  return new Map(
    rows.map(({ transactionId, ...link }) => [transactionId, link]),
  );
}

/** The transaction's link with the entry's own facts, or null when it has none. */
export async function readTransactionLink(
  m: EntityManager,
  userId: string,
  transactionId: string,
): Promise<TransactionSharedLink | null> {
  const link = await linkOfTransaction(m, userId, transactionId);
  if (!link) return null;
  if (link.title === null) return { ...link, entry: null };
  const rows = returnedRows<NonNullable<TransactionSharedLink["entry"]>>(
    await m.query(
      `SELECT g.name AS "groupName", e.type, e.state,
              TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS date,
              ${ownCashSql("e", "me.participant_id")}::text AS "ownAmount",
              e.original_currency_code AS "currencyCode"
         FROM shared_entries e
         JOIN shared_groups g ON g.id = e.group_id
         LEFT JOIN shared_memberships me
           ON me.group_id = g.id AND me.user_id = $1 AND me.revoked_at IS NULL
        WHERE e.id = $2 AND ${readableGroupSql("g", "$1")}`,
      [userId, link.entryId],
    ),
  );
  return { ...link, entry: rows[0] ?? null };
}

/** The reader's own transactions in the shape the entry side lists them. */
export function linkTransactionRowsQuery(
  m: EntityManager,
  userId: string,
): SelectQueryBuilder<Transaction> {
  return m
    .getRepository(Transaction)
    .createQueryBuilder("t")
    .innerJoin("accounts", "a", "a.id = t.account_id")
    .leftJoin("payees", "p", "p.id = t.payee_id")
    .select("t.id", "transactionId")
    .addSelect("TO_CHAR(t.transaction_date, 'YYYY-MM-DD')", "date")
    .addSelect("COALESCE(p.name, t.payee_name)", "payeeName")
    .addSelect("t.description", "description")
    .addSelect("t.account_id", "accountId")
    .addSelect("a.name", "accountName")
    .addSelect("t.amount", "amount")
    .addSelect("t.currency_code", "currencyCode")
    .addSelect("t.original_amount", "originalAmount")
    .addSelect("t.original_currency_code", "originalCurrencyCode")
    .addSelect("t.status", "status")
    .addSelect("t.is_split", "isSplit")
    .where("t.user_id = :linkUserId", { linkUserId: userId });
}

/** Numbers at the boundary: a raw read returns `numeric` as text. */
export function toLinkTransactionRow<T extends LinkTransactionRow>(row: T): T {
  return {
    ...row,
    amount: Number(row.amount),
    originalAmount:
      row.originalAmount === null ? null : Number(row.originalAmount),
  };
}

/** The reader's own transactions linked to an entry, oldest first. */
export async function readEntryLinks(
  m: EntityManager,
  userId: string,
  entryId: string,
): Promise<(LinkTransactionRow & { id: string })[]> {
  const rows = await linkTransactionRowsQuery(m, userId)
    .innerJoin("shared_transaction_links", "l", "l.transaction_id = t.id")
    .addSelect("l.id", "id")
    .andWhere("l.user_id = :linkUserId AND l.entry_id = :linkEntryId", {
      linkEntryId: entryId,
    })
    .orderBy("t.transaction_date", "ASC")
    .addOrderBy("l.created_at", "ASC")
    .addOrderBy("l.id", "ASC")
    .getRawMany<LinkTransactionRow & { id: string }>();
  return rows.map(toLinkTransactionRow);
}

/** How many of the reader's own transactions each entry holds. */
export async function readLinkedCounts(
  m: EntityManager,
  userId: string,
  entryIds: readonly string[],
): Promise<Map<string, number>> {
  if (entryIds.length === 0) return new Map();
  const rows = returnedRows<{ entryId: string; count: number }>(
    await m.query(
      `SELECT entry_id AS "entryId", COUNT(*)::int AS count
         FROM shared_transaction_links
        WHERE user_id = $1 AND entry_id = ANY($2::uuid[]) GROUP BY entry_id`,
      [userId, [...entryIds]],
    ),
  );
  return new Map(rows.map((row) => [row.entryId, row.count]));
}
