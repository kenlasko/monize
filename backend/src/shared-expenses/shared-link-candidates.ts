import type { EntityManager, SelectQueryBuilder } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { addDaysYMD } from "../common/date-utils";
import { applyTransactionSearch } from "../transactions/apply-transaction-search";
import type { Transaction } from "../transactions/entities/transaction.entity";
import { applyRegisterOrder } from "../transactions/register-order";
import type {
  SharedEntryCandidatesDto,
  SharedTransactionCandidatesDto,
} from "./dto/shared-transaction-link.dto";
import { sharedError } from "./shared-errors";
import {
  entryLinkRefusal,
  type LinkTransactionRow,
  linkTransactionRowsQuery,
  linkableToSharedEntrySql,
  ownCashSql,
  readRegisterLinks,
  refuseTaken,
  requireLinkEntry,
  requireLinkTransaction,
  toLinkTransactionRow,
  transactionLinkRefusal,
} from "./shared-transaction-links";
import type { SharedEntry } from "./shared-types";

/**
 * The two pickers' lists: transactions an entry could be linked to, and entries
 * a transaction could be linked to. Filtered, ordered and paged in SQL with the
 * twins of `linkRefusal`, so a page never offers a row the link would refuse and
 * never comes back short while a later page holds matches.
 */

export const LINK_CANDIDATE_DAYS = 60;
export const LINK_CANDIDATE_PAGE = 50;

export interface LinkCandidatePage<T> {
  items: T[];
  nextOffset: number | null;
  /** The dates searched, which an empty list names. */
  startDate: string;
  endDate: string;
}

export interface LinkEntryRow {
  groupId: string;
  groupName: string;
  entryId: string;
  title: string;
  type: SharedEntry["type"];
  state: SharedEntry["state"];
  date: string;
  /** The reader's own signed amount, in `currencyCode`. */
  ownAmount: string;
  currencyCode: string;
}

/**
 * A bound the reader did not give is 60 days beyond the record being linked, or
 * beyond the bound they did give when that is further out, so one bound alone
 * never makes a window that ends before it starts.
 */
export function candidateWindow(
  date: string,
  query: { startDate?: string; endDate?: string },
): { startDate: string; endDate: string } {
  const { startDate, endDate } = query;
  const earliest = endDate && endDate < date ? endDate : date;
  const latest = startDate && startDate > date ? startDate : date;
  return {
    startDate: startDate ?? addDaysYMD(earliest, -LINK_CANDIDATE_DAYS),
    endDate: endDate ?? addDaysYMD(latest, LINK_CANDIDATE_DAYS),
  };
}

function candidatePage<T>(
  rows: T[],
  offset: number,
  window: { startDate: string; endDate: string },
): LinkCandidatePage<T> {
  return {
    items: rows.slice(0, LINK_CANDIDATE_PAGE),
    nextOffset:
      rows.length > LINK_CANDIDATE_PAGE ? offset + LINK_CANDIDATE_PAGE : null,
    ...window,
  };
}

/** Closest first: exact currency and amount, then date, then register order. */
function orderByCloseness(
  qb: SelectQueryBuilder<Transaction>,
  entry: { date: string; currencyCode: string; ownAmount: string },
): void {
  applyRegisterOrder(qb, "t", "DESC");
  const registerOrder = Object.entries(qb.expressionMap.orderBys);
  qb.orderBy(
    `CASE WHEN COALESCE(t.original_currency_code, t.currency_code) = :linkCurrency
           AND ABS(CASE WHEN t.original_currency_code IS NULL THEN t.amount
                        ELSE COALESCE(t.original_amount, t.amount) END)
               = ABS(CAST(:linkAmount AS numeric)) THEN 0 ELSE 1 END`,
    "ASC",
  )
    .addOrderBy("ABS(t.transaction_date - CAST(:linkDate AS date))", "ASC")
    .setParameters({
      linkCurrency: entry.currencyCode,
      linkAmount: entry.ownAmount,
      linkDate: entry.date,
    });
  for (const [column, order] of registerOrder) {
    if (typeof order === "string") qb.addOrderBy(column, order);
    else qb.addOrderBy(column, order.order, order.nulls);
  }
}

/** The reader's own transactions that could be linked to an entry. */
export async function readTransactionCandidates(
  m: EntityManager,
  userId: string,
  target: { groupId: string; entryId: string },
  query: SharedTransactionCandidatesDto,
): Promise<LinkCandidatePage<LinkTransactionRow>> {
  const entry = await requireLinkEntry(
    m,
    userId,
    target.groupId,
    target.entryId,
  );
  const refusal = entryLinkRefusal(entry);
  if (refusal) sharedError(refusal);
  const window = candidateWindow(entry.date, query);
  const offset = query.offset ?? 0;
  const qb = linkTransactionRowsQuery(m, userId)
    .andWhere(linkableToSharedEntrySql("t"))
    .andWhere("SIGN(t.amount) = :linkDirection", {
      linkDirection: entry.direction,
    })
    .andWhere(
      "NOT EXISTS (SELECT 1 FROM shared_transaction_links taken WHERE taken.transaction_id = t.id)",
    )
    .andWhere("t.transaction_date BETWEEN :linkFrom AND :linkTo", {
      linkFrom: window.startDate,
      linkTo: window.endDate,
    });
  if (query.accountId)
    qb.andWhere("t.account_id = :linkAccountId", {
      linkAccountId: query.accountId,
    });
  await applyTransactionSearch(m, qb, query.search, {
    userId,
    transaction: "t",
    grain: "transaction",
    paramPrefix: "linkSrch",
  });
  orderByCloseness(qb, entry);
  const rows = await qb
    .offset(offset)
    .limit(LINK_CANDIDATE_PAGE + 1)
    .getRawMany<LinkTransactionRow>();
  return candidatePage(rows.map(toLinkTransactionRow), offset, window);
}

/** The entries, across the reader's groups, a transaction could be linked to. */
export async function readEntryCandidates(
  m: EntityManager,
  userId: string,
  transactionId: string,
  query: SharedEntryCandidatesDto,
): Promise<LinkCandidatePage<LinkEntryRow>> {
  const transaction = await requireLinkTransaction(m, userId, transactionId);
  const held = (await readRegisterLinks(m, userId, [transactionId])).get(
    transactionId,
  );
  if (held) refuseTaken(held);
  const refusal = transactionLinkRefusal(transaction);
  if (refusal) sharedError(refusal);
  const window = candidateWindow(transaction.date, query);
  const offset = query.offset ?? 0;
  const rows = returnedRows<LinkEntryRow>(
    await m.query(
      `SELECT c."groupId", c."groupName", c."entryId", c.title, c.type, c.state,
              TO_CHAR(c.entry_date, 'YYYY-MM-DD') AS date,
              c.own::text AS "ownAmount", c."currencyCode"
         FROM (
           SELECT e.id AS "entryId", e.group_id AS "groupId", g.name AS "groupName",
                  e.title, e.type, e.state, e.entry_date, e.created_at,
                  e.original_currency_code AS "currencyCode",
                  ${ownCashSql("e", "me.participant_id")} AS own
             FROM shared_entries e
             JOIN shared_groups g ON g.id = e.group_id
             JOIN shared_memberships me
               ON me.group_id = e.group_id AND me.user_id = $1 AND me.revoked_at IS NULL
            WHERE e.state <> 'REVERSED'
              AND e.entry_date BETWEEN $2::date AND $3::date
              AND ($4::uuid IS NULL OR e.group_id = $4::uuid)
              AND ($5::text IS NULL
                   OR strpos(lower(e.title), lower($5::text)) > 0
                   OR strpos(lower(COALESCE(e.note, '')), lower($5::text)) > 0
                   OR strpos(lower(COALESCE(e.category_label, '')), lower($5::text)) > 0)
         ) c
        WHERE SIGN(c.own) = $6::int
        ORDER BY CASE WHEN c."currencyCode" = $7 AND ABS(c.own) = ABS($8::numeric)
                      THEN 0 ELSE 1 END,
                 ABS(c.entry_date - $9::date),
                 c.entry_date DESC, c.created_at DESC, c."entryId" DESC
        LIMIT $10 OFFSET $11`,
      [
        userId,
        window.startDate,
        window.endDate,
        query.groupId ?? null,
        query.search?.trim() || null,
        transaction.direction,
        transaction.enteredCurrencyCode,
        transaction.enteredAmount,
        transaction.date,
        LINK_CANDIDATE_PAGE + 1,
        offset,
      ],
    ),
  );
  return candidatePage(rows, offset, window);
}
