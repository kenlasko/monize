import { BadRequestException } from "@nestjs/common";
import { ObjectLiteral, SelectQueryBuilder } from "typeorm";
import { assertStringParam } from "../common/query-param-utils";
import { tr } from "../i18n/translate";
import { RegisterSortDirection } from "../transactions/register-order";

/**
 * The columns the brokerage register (`GET /investment-transactions`) can be
 * sorted by, written once.
 *
 * The browser declares the same list in
 * `frontend/src/lib/investment-transaction-sort.ts`, and
 * `investment-register-sort.contract.spec.ts` fails when the two differ: a
 * field the browser offers that this list lacks is a 400 behind a column
 * header, and a field accepted here that the browser omits is a column nobody
 * can sort by.
 *
 * One per column the register draws. The money columns order by the stored
 * figure in the row's own currency, the way the cash register's Amount column
 * does: a sort is a reading aid, never a sum, so no rate is involved. Two
 * consequences of ordering by a stored column rather than by what the cell
 * draws (the paged query cannot order by a computed expression): a bond
 * redemption orders by its stored proceeds, without the accrued interest its
 * Total cell adds from the companion row, and Action and Status order by their
 * stored codes, as the transaction register's Status does, not by the
 * translated label.
 */
export const INVESTMENT_TRANSACTION_SORT_FIELDS = [
  "date",
  "account",
  "action",
  "symbol",
  "shares",
  "price",
  "charges",
  "total",
  "status",
] as const;

export type InvestmentTransactionSortField =
  (typeof INVESTMENT_TRANSACTION_SORT_FIELDS)[number];

export interface InvestmentTransactionSort {
  field: InvestmentTransactionSortField;
  direction: RegisterSortDirection;
}

/** Newest first: the order the register had before it could be sorted. */
export const DEFAULT_INVESTMENT_TRANSACTION_SORT: InvestmentTransactionSort = {
  field: "date",
  direction: "DESC",
};

/**
 * The join aliases `findAll` gives the account and the security. The sort
 * reads them, so they are named once rather than restated in the query.
 */
export const INVESTMENT_REGISTER_ALIASES = {
  transaction: "it",
  account: "account",
  security: "security",
} as const;

/**
 * The primary ORDER BY term for a field.
 *
 * Always `alias.property`: `findAll` pages a query with joins, which TypeORM
 * does by selecting DISTINCT ids plus the order columns from a subquery, and
 * it resolves each order key by splitting on the dot. A computed expression
 * there throws.
 *
 * A nullable column's blanks sink in both directions (a cash dividend has no
 * shares, an interest posting no symbol): an absent value is not the smallest
 * one, and reversing the sort should not fill the top of the register with
 * rows that have nothing in the column being sorted by. The transaction
 * register does the same (`registerPrimaryOrder`).
 */
export function investmentRegisterPrimaryOrder(
  field: InvestmentTransactionSortField,
): {
  expression: string;
  nulls?: "NULLS LAST";
} {
  const { transaction: it, account, security } = INVESTMENT_REGISTER_ALIASES;
  switch (field) {
    case "date":
      return { expression: `${it}.transactionDate` };
    case "account":
      return { expression: `${account}.name`, nulls: "NULLS LAST" };
    case "action":
      return { expression: `${it}.action` };
    case "symbol":
      return { expression: `${security}.symbol`, nulls: "NULLS LAST" };
    case "shares":
      return { expression: `${it}.quantity`, nulls: "NULLS LAST" };
    case "price":
      return { expression: `${it}.price`, nulls: "NULLS LAST" };
    case "charges":
      return { expression: `${it}.commission` };
    case "total":
      return { expression: `${it}.totalAmount` };
    case "status":
      return { expression: `${it}.status`, nulls: "NULLS LAST" };
  }
}

/**
 * Applies the brokerage register's full ordering.
 *
 * Under any field but the date, the date is the second key, so one symbol's
 * (or one action's) rows still read chronologically. Then `createdAt` and the
 * id, both in the list's direction, so rows that tie on everything a reader
 * can see keep one order from page to page: without a unique last key a tie
 * can straddle a page boundary and show a row twice or not at all.
 */
export function applyInvestmentRegisterOrder<T extends ObjectLiteral>(
  queryBuilder: SelectQueryBuilder<T>,
  sort: InvestmentTransactionSort = DEFAULT_INVESTMENT_TRANSACTION_SORT,
): SelectQueryBuilder<T> {
  const it = INVESTMENT_REGISTER_ALIASES.transaction;
  const { field, direction } = sort;
  const primary = investmentRegisterPrimaryOrder(field);
  queryBuilder.orderBy(primary.expression, direction, primary.nulls);
  if (field !== "date") {
    queryBuilder.addOrderBy(`${it}.transactionDate`, direction);
  }
  queryBuilder.addOrderBy(`${it}.createdAt`, direction);
  queryBuilder.addOrderBy(`${it}.id`, direction);
  return queryBuilder;
}

/**
 * The `sortBy` / `sortDirection` query parameters, validated. Absent means
 * the default, so a caller that sends neither keeps the newest-first register.
 * `assertStringParam` rejects a repeated key (an array) before anything is
 * compared with it.
 */
export function parseInvestmentTransactionSort(
  sortBy: unknown,
  sortDirection: unknown,
): InvestmentTransactionSort {
  const rawField = assertStringParam(sortBy, "sortBy")?.trim();
  let field = DEFAULT_INVESTMENT_TRANSACTION_SORT.field;
  if (rawField) {
    const match = INVESTMENT_TRANSACTION_SORT_FIELDS.find(
      (candidate) => candidate === rawField.toLowerCase(),
    );
    if (!match) {
      const allowed = INVESTMENT_TRANSACTION_SORT_FIELDS.join(", ");
      throw new BadRequestException(
        tr(
          "errors.transactions.invalidSortBy",
          `Invalid sortBy: ${rawField}. Must be one of: ${allowed}`,
          { sortBy: rawField, allowed },
        ),
      );
    }
    field = match;
  }

  const rawDirection = assertStringParam(sortDirection, "sortDirection")
    ?.trim()
    .toLowerCase();
  let direction = DEFAULT_INVESTMENT_TRANSACTION_SORT.direction;
  if (rawDirection) {
    if (rawDirection !== "asc" && rawDirection !== "desc") {
      throw new BadRequestException(
        tr(
          "errors.transactions.invalidSortDirection",
          `Invalid sortDirection: ${rawDirection}. Must be one of: asc, desc`,
          { sortDirection: rawDirection },
        ),
      );
    }
    direction = rawDirection === "asc" ? "ASC" : "DESC";
  }
  return { field, direction };
}
