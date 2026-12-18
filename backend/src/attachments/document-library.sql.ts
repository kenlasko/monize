import { linkedInvestmentTransactionIdSql } from "../common/investment-filter.util";
import { UTC_INSTANT_TEXT_FORMAT } from "../common/users-by-timezone.util";
import {
  ATTACHMENT_PARENT_KINDS,
  type AttachmentParentKind,
  parentColumn,
} from "./attachment-parent";
import {
  attachmentOriginalSql,
  primaryAttachmentSql,
} from "./primary-attachment.util";
import type {
  DocumentLibraryOrder,
  DocumentLibrarySort,
} from "./dto/list-document-library.dto";

/**
 * The SQL of the Settings > Documents library (`DocumentLibraryService`).
 *
 * Every statement here is restricted to `ta.user_id = $1` and is parameterized;
 * the only text interpolated into it is this file's own constants (column
 * names from `parentColumn`, the sort whitelist below), never request input.
 */

/** The SQL column that holds a parent of `kind`. */
export function parentKindColumn(kind: AttachmentParentKind): string {
  return parentColumn({ kind, id: "" });
}

/**
 * The parent kind of the row aliased `alias`, as text. Exactly one parent
 * column is set (`chk_attachment_one_parent`), so the order of the arms does
 * not matter; the list of kinds is the one `attachment-parent.ts` owns.
 */
export function parentKindSql(alias: string): string {
  const arms = ATTACHMENT_PARENT_KINDS.map(
    (kind) =>
      `WHEN ${alias}.${parentKindColumn(kind)} IS NOT NULL THEN '${kind}'`,
  ).join(" ");
  return `CASE ${arms} END`;
}

/** The scan original of `ta`, joined as `orig` (at most one, by unique index). */
const ORIGINAL_JOIN = `LEFT JOIN transaction_attachments orig
             ON ${attachmentOriginalSql("ta.id", "orig")}
            AND orig.user_id = ta.user_id`;

/** What a sort key orders by. `filename` ignores case, as a reader expects. */
const SORT_EXPRESSIONS: Record<DocumentLibrarySort, string> = {
  createdAt: "ta.created_at",
  filename: "LOWER(ta.filename)",
  byteSize: "ta.byte_size",
  contentType: "ta.content_type",
};

/** `ORDER BY` for a whitelisted key and direction, with `ta.id` as the tiebreak. */
export function documentLibraryOrderSql(
  sort: DocumentLibrarySort,
  order: DocumentLibraryOrder,
): string {
  const direction = order === "asc" ? "ASC" : "DESC";
  return `${SORT_EXPRESSIONS[sort]} ${direction}, ta.id ${direction}`;
}

/**
 * The page's restriction after `ta.user_id = $1` and the primary predicate:
 * an optional parent kind and an optional filename pattern, the latter bound
 * at `$<patternIndex>`.
 */
export function documentLibraryFilterSql(
  parentKind: AttachmentParentKind | undefined,
  patternIndex: number | null,
): string {
  const clauses = [`ta.user_id = $1`, primaryAttachmentSql("ta")];
  if (parentKind !== undefined) {
    clauses.push(`ta.${parentKindColumn(parentKind)} IS NOT NULL`);
  }
  if (patternIndex !== null) {
    clauses.push(`ta.filename ILIKE $${patternIndex}`);
  }
  return clauses.join(" AND ");
}

/** How many rows the filter matches, for the pagination envelope. */
export function documentLibraryCountSql(where: string): string {
  return `SELECT COUNT(*) AS total FROM transaction_attachments ta WHERE ${where}`;
}

/**
 * One page of documents, each beside its scan original and the labels of its
 * parent. Every parent table is LEFT JOINed, so a parent row the caller cannot
 * read under RLS (or that a concurrent delete removed) leaves its labels NULL
 * rather than dropping the document.
 */
export function documentLibraryPageSql(
  where: string,
  orderBy: string,
  limitIndex: number,
  offsetIndex: number,
): string {
  return `SELECT ta.id, ta.filename, ta.content_type, ta.byte_size,
                ta.document_kind,
                TO_CHAR(ta.created_at, ${UTC_INSTANT_TEXT_FORMAT}) AS created_at,
                ta.storage_provider, ta.storage_key,
                ${parentKindSql("ta")} AS parent_kind,
                ta.transaction_id, ta.warranty_id, ta.account_id,
                ta.account_statement_id, ta.shared_group_id, ta.shared_entry_id,
                orig.id AS orig_id, orig.byte_size AS orig_byte_size,
                TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS tx_date,
                COALESCE(t.payee_name, tp.name) AS tx_payee,
                t.amount AS tx_amount,
                t.currency_code AS tx_currency,
                t.account_id AS tx_account_id,
                tacc.name AS tx_account_name,
                ${linkedInvestmentTransactionIdSql("t")} AS tx_investment_id,
                w.name AS w_name,
                acc.name AS acc_name,
                st.account_id AS st_account_id,
                stacc.name AS st_account_name,
                TO_CHAR(st.statement_date, 'YYYY-MM-DD') AS st_date,
                sg.name AS sg_name,
                se.group_id AS se_group_id,
                seg.name AS se_group_name,
                se.title AS se_title,
                TO_CHAR(se.entry_date, 'YYYY-MM-DD') AS se_date
           FROM transaction_attachments ta
           ${ORIGINAL_JOIN}
           LEFT JOIN transactions t ON t.id = ta.transaction_id
           LEFT JOIN payees tp ON tp.id = t.payee_id
           LEFT JOIN accounts tacc ON tacc.id = t.account_id
           LEFT JOIN warranties w ON w.id = ta.warranty_id
           LEFT JOIN accounts acc ON acc.id = ta.account_id
           LEFT JOIN account_statements st ON st.id = ta.account_statement_id
           LEFT JOIN accounts stacc ON stacc.id = st.account_id
           LEFT JOIN shared_groups sg ON sg.id = ta.shared_group_id
           LEFT JOIN shared_entries se ON se.id = ta.shared_entry_id
           LEFT JOIN shared_groups seg ON seg.id = se.group_id
          WHERE ${where}
          ORDER BY ${orderBy}
          LIMIT $${limitIndex} OFFSET $${offsetIndex}`;
}

/**
 * Every figure of the summary in ONE statement, so all of them are read from
 * one snapshot: under READ COMMITTED each statement of a transaction sees its
 * own, and separate aggregates could straddle a concurrent upload and break
 * the invariants below.
 *
 * `docs` is every row the user stores, scan originals included, each beside
 * whether it is a primary, its parent kind and (on a primary) its original's
 * size. Two bases, each stated once:
 *
 * - a DOCUMENT is a primary plus its scan original: `byContentType` (grouped
 *   by the primary's type) and `byParentKind` count primaries and sum
 *   `byte_size + orig_bytes`;
 * - a FILE is every stored row: `byStorageProvider` counts and sums each one,
 *   since an original can sit in another backend than its primary while a
 *   relocation is under way.
 *
 * So `totalBytes` equals the bytes of each of the three breakdowns,
 * `totalItems` the count of the first two, and the provider count is
 * `totalItems + scanOriginals.count`. An original's primary is always the same
 * user's (`attachment_pair_parent`), which is what makes the two bases sum to
 * the same bytes. The breakdowns come back as JSON arrays, already ordered.
 */
export const DOCUMENT_LIBRARY_SUMMARY_SQL = `WITH docs AS (
  SELECT ta.id, ta.filename, ta.content_type, ta.byte_size, ta.storage_provider,
         ta.created_at,
         ${primaryAttachmentSql("ta")} AS is_primary,
         ${parentKindSql("ta")} AS parent_kind,
         COALESCE(orig.byte_size, 0) AS orig_bytes
    FROM transaction_attachments ta
    ${ORIGINAL_JOIN}
   WHERE ta.user_id = $1
)
SELECT
  (SELECT COUNT(*) FROM docs WHERE is_primary) AS total_items,
  (SELECT COALESCE(SUM(byte_size), 0) FROM docs) AS total_bytes,
  (SELECT COUNT(*) FROM docs WHERE NOT is_primary) AS scan_count,
  (SELECT COALESCE(SUM(byte_size), 0) FROM docs WHERE NOT is_primary) AS scan_bytes,
  (SELECT COALESCE(json_agg(x ORDER BY x.count DESC, x.content_type), '[]'::json)
     FROM (SELECT content_type, COUNT(*) AS count,
                  SUM(byte_size + orig_bytes) AS bytes
             FROM docs WHERE is_primary GROUP BY content_type) x) AS by_content_type,
  (SELECT COALESCE(json_agg(x ORDER BY x.count DESC, x.kind), '[]'::json)
     FROM (SELECT parent_kind AS kind, COUNT(*) AS count,
                  SUM(byte_size + orig_bytes) AS bytes
             FROM docs WHERE is_primary GROUP BY parent_kind) x) AS by_parent_kind,
  (SELECT COALESCE(json_agg(x ORDER BY x.count DESC, x.provider), '[]'::json)
     FROM (SELECT storage_provider AS provider, COUNT(*) AS count,
                  SUM(byte_size) AS bytes
             FROM docs GROUP BY storage_provider) x) AS by_storage_provider,
  (SELECT json_build_object('id', id, 'filename', filename, 'byteSize', byte_size)
     FROM docs WHERE is_primary
    ORDER BY byte_size DESC, created_at DESC, id
    LIMIT 1) AS largest`;
