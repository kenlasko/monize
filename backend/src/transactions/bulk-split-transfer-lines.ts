import { EntityManager } from "typeorm";
import type { CategoryPartner } from "./transfer-category-partner";

/**
 * Which of a split parent's transfer lines the register showed, the lines a
 * bulk update with a Transfer category writes (issue #3053). Each key narrows
 * as the register's filter of the same name does; an absent key leaves the
 * lines unrestricted by it.
 */
export interface TransferLineFilter {
  /** The lines in these categories; `undefined` for every line. */
  readonly categoryIds?: readonly string[];
  /** The lines inside the amount range the register drew the split by. */
  readonly amountFrom?: number;
  readonly amountTo?: number;
  /** The lines a search matched at split grain. */
  readonly splitIds?: readonly string[];
  /** The lines carrying one of these tags, or every line of a parent that does. */
  readonly tagIds?: readonly string[];
}

/** A shown transfer line and the row in the other account it created. */
export interface ShownTransferLine {
  readonly id: string;
  readonly parentId: string;
  /** The linked row, when the same person owns it; otherwise `null`. */
  readonly linkedTransactionId: string | null;
}

/**
 * The transfer lines of these parents a filter shows. The caller holds the
 * parent row locks, so the lines cannot change before the write.
 * `transaction_splits` has no `user_id`, so the read is scoped through the
 * parent; the linked row is named only when it is the same person's, as
 * across two owners the other side's category is theirs (INV-CATEGORY-002).
 */
export async function readShownTransferLines(
  m: EntityManager,
  userId: string,
  parentIds: readonly string[],
  filter: TransferLineFilter,
): Promise<ShownTransferLine[]> {
  if (parentIds.length === 0) return [];
  const rows: {
    id: string;
    parentId: string;
    linkedTransactionId: string | null;
  }[] =
    (await m.query(
      `SELECT s.id,
              s.transaction_id AS "parentId",
              l.id AS "linkedTransactionId"
         FROM transaction_splits s
         JOIN transactions t ON t.id = s.transaction_id
         LEFT JOIN transactions l
           ON l.id = s.linked_transaction_id
          AND l.user_id = $1
          AND l.is_transfer = true
        WHERE t.user_id = $1
          AND s.transaction_id = ANY($2::uuid[])
          AND s.transfer_account_id IS NOT NULL
          AND ($3::uuid[] IS NULL OR s.category_id = ANY($3::uuid[]))
          AND ($4::numeric IS NULL OR s.amount >= $4::numeric)
          AND ($5::numeric IS NULL OR s.amount <= $5::numeric)
          AND ($6::uuid[] IS NULL OR s.id = ANY($6::uuid[]))
          AND ($7::uuid[] IS NULL
               OR EXISTS (SELECT 1 FROM transaction_tags tl_tt
                           WHERE tl_tt.transaction_id = s.transaction_id
                             AND tl_tt.tag_id = ANY($7::uuid[]))
               OR EXISTS (SELECT 1 FROM transaction_split_tags tl_stt
                           WHERE tl_stt.transaction_split_id = s.id
                             AND tl_stt.tag_id = ANY($7::uuid[])))
        ORDER BY s.id`,
      [
        userId,
        [...parentIds],
        filter.categoryIds ? [...filter.categoryIds] : null,
        filter.amountFrom ?? null,
        filter.amountTo ?? null,
        filter.splitIds ? [...filter.splitIds] : null,
        filter.tagIds && filter.tagIds.length > 0 ? [...filter.tagIds] : null,
      ],
    )) ?? [];
  return rows.map((row) => ({
    id: row.id,
    parentId: row.parentId,
    linkedTransactionId: row.linkedTransactionId ?? null,
  }));
}

/**
 * The category partners a shown transfer line contributes: the line itself,
 * and the row in the other account, so the transfer keeps one category
 * (INV-CATEGORY-002).
 */
export function transferLinePartners(
  lines: readonly ShownTransferLine[],
): CategoryPartner[] {
  return lines.flatMap((line): CategoryPartner[] => [
    { kind: "line", id: line.id, parentId: line.parentId },
    ...(line.linkedTransactionId
      ? [{ kind: "leg" as const, id: line.linkedTransactionId }]
      : []),
  ]);
}
