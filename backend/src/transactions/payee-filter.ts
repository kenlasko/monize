import type { WhereExpressionBuilder } from "typeorm";

/**
 * The payee filter a register-shaped query reads: either the payees to keep
 * (`payeeIds`) or the payees to hide (`excludePayeeIds`).
 *
 * The exclude form exists so "every payee but these" is a short list. The
 * register's payee picker used to express it by naming every other payee, and
 * a few thousand UUIDs in the query string pass Node's 16 KiB header limit, so
 * the page failed. A transaction with NO payee is kept by an exclude filter:
 * the filter hides the payees named, it does not demand a payee.
 */
export interface PayeeFilter {
  payeeIds?: string[];
  excludePayeeIds?: string[];
}

/** Whether the filter narrows the rows at all. */
export function payeeFilterNarrows(filter: PayeeFilter | undefined): boolean {
  return (
    (filter?.payeeIds?.length ?? 0) > 0 ||
    (filter?.excludePayeeIds?.length ?? 0) > 0
  );
}

/**
 * Add the payee filter to a query. `column` is the qualified payee column
 * (`transaction.payeeId`, `t.payeeId`); `param` prefixes the bound names so
 * two filters on one query cannot collide. A filter naming both lists keeps
 * the named payees less the hidden ones.
 */
export function applyPayeeFilter(
  qb: WhereExpressionBuilder,
  column: string,
  filter: PayeeFilter | undefined,
  param = "payeeFilter",
): void {
  if (filter?.payeeIds && filter.payeeIds.length > 0) {
    qb.andWhere(`${column} = ANY(:${param}Include)`, {
      [`${param}Include`]: filter.payeeIds,
    });
  }
  if (filter?.excludePayeeIds && filter.excludePayeeIds.length > 0) {
    qb.andWhere(`(${column} IS NULL OR ${column} <> ALL(:${param}Exclude))`, {
      [`${param}Exclude`]: filter.excludePayeeIds,
    });
  }
}
