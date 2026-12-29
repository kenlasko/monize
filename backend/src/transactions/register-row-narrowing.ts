import { SelectQueryBuilder } from "typeorm";
import { primaryAttachmentSql } from "../attachments/primary-attachment.util";
import { attachmentReachableFromTransactionSql } from "../attachments/attachment-parent";
import { TransactionStatus } from "./entities/transaction.entity";
import type { AmountDirection } from "./amount-range.util";
import { buildTagKeyFilterClause, TagKeyFilter } from "./tag-key-filter.util";

/**
 * The register filters that narrow on the transaction row alone: entry status,
 * entry currency, attachment presence and the KEY:VALUE tag filter.
 *
 * Every member is REQUIRED (`T | undefined`, not `T?`), so a caller building
 * this shape has to name each filter: omitting one is a compile error rather
 * than a select-all bulk command that silently reaches the rows the register
 * hid (the bulk filter once carried none of these four).
 */
export interface RegisterRowNarrowing {
  statuses: TransactionStatus[] | undefined;
  originalCurrencyCodes: string[] | undefined;
  hasAttachments: boolean | undefined;
  tagKeyFilter: TagKeyFilter | undefined;
}

/**
 * The register filters a totals read takes in its options, so the figures
 * drawn beside the list (its monthly chart, its summary, its grouped totals)
 * describe the rows the list shows. Absent ones filter nothing.
 */
export interface RegisterTotalsFilters extends Partial<RegisterRowNarrowing> {
  /** How the amount bounds read the sign (`amount-range.util.ts`). */
  amountDirection?: AmountDirection;
}

/** Whether any of the row-level register filters is set. */
export function registerRowNarrows(
  filters: Partial<RegisterRowNarrowing> | undefined,
): boolean {
  return !!(
    (filters?.statuses && filters.statuses.length > 0) ||
    (filters?.originalCurrencyCodes &&
      filters.originalCurrencyCodes.length > 0) ||
    filters?.hasAttachments !== undefined ||
    filters?.tagKeyFilter
  );
}

/**
 * Apply the row-level register filters to a query over `transactionAlias`.
 *
 * Written once for every query that must select the register's rows: the paged
 * listing and its export, the running balance's id subquery, the select-all
 * bulk update and delete, and the totals drawn beside the list. `paramPrefix`
 * keeps each caller's parameter names and subquery aliases unique, because the
 * balance subquery's parameters are copied onto the listing that embeds it.
 */
export function applyRegisterRowNarrowing<T extends object>(
  queryBuilder: SelectQueryBuilder<T>,
  transactionAlias: string,
  filters: RegisterRowNarrowing,
  paramPrefix: string,
): void {
  const t = transactionAlias;
  const p = paramPrefix;

  if (filters.tagKeyFilter) {
    const { clause, params } = buildTagKeyFilterClause(
      t,
      filters.tagKeyFilter,
      `${p}Tkf`,
    );
    queryBuilder.andWhere(clause, params);
  }

  if (filters.statuses && filters.statuses.length > 0) {
    queryBuilder.andWhere(`${t}.status IN (:...${p}Statuses)`, {
      [`${p}Statuses`]: filters.statuses,
    });
  }

  if (
    filters.originalCurrencyCodes &&
    filters.originalCurrencyCodes.length > 0
  ) {
    queryBuilder.andWhere(
      `${t}.original_currency_code IN (:...${p}Currencies)`,
      { [`${p}Currencies`]: filters.originalCurrencyCodes },
    );
  }

  // Attachment presence. An EXISTS subquery against the separate
  // transaction_attachments table keeps this out of the heavily-joined main
  // query, so it never multiplies rows or corrupts pagination. Primaries only:
  // a scan pair's hidden original is not an attachment the user has, so "no
  // attachments" must not be false because one is stored behind the row they
  // deleted the visible half of. The row's own attachments and its linked
  // warranties' documents alike (attachment-parent.ts).
  if (filters.hasAttachments !== undefined) {
    const ta = `${p}Ta`;
    const existsSubquery =
      `SELECT 1 FROM transaction_attachments ${ta} WHERE ` +
      `${attachmentReachableFromTransactionSql(ta, `${t}.id`)} ` +
      `AND ${primaryAttachmentSql(ta)}`;
    queryBuilder.andWhere(
      filters.hasAttachments
        ? `EXISTS (${existsSubquery})`
        : `NOT EXISTS (${existsSubquery})`,
    );
  }
}
