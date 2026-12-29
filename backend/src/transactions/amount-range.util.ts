import { BadRequestException } from "@nestjs/common";
import type { SelectQueryBuilder } from "typeorm";
import { assertStringParam } from "../common/query-param-utils";
import { tr } from "../i18n/translate";

/**
 * Which way the money moved, and with it how the bounds of an amount filter
 * read: money in, money out, or either.
 */
export const AMOUNT_DIRECTIONS = ["any", "in", "out"] as const;

export type AmountDirection = (typeof AMOUNT_DIRECTIONS)[number];

/**
 * The register's amount filter.
 *
 * With no `amountDirection` the bounds compare the SIGNED amount: links made
 * before the direction existed, the AI Assistant and the MCP tools send them
 * that way. With one, the bounds are magnitudes and compare `ABS(amount)`,
 * and `in` / `out` also hold the sign, with or without a bound.
 */
export interface AmountRange {
  readonly amountFrom?: number;
  readonly amountTo?: number;
  readonly amountDirection?: AmountDirection;
}

/** The `amountDirection` query value; anything but a known one is refused. */
export function parseAmountDirection(
  value: unknown,
): AmountDirection | undefined {
  const direction = assertStringParam(value, "amountDirection");
  if (direction === undefined) return undefined;
  const known = AMOUNT_DIRECTIONS.find((name) => name === direction);
  if (known === undefined) {
    const options = AMOUNT_DIRECTIONS.join(", ");
    throw new BadRequestException(
      tr(
        "errors.params.mustBeOneOf",
        `The value of "amountDirection" must be one of: ${options}`,
        { param: "amountDirection", options },
      ),
    );
  }
  return known;
}

/**
 * Whether the filter leaves any row out: a bound, or a direction that holds
 * the sign. `any` with no bound filters nothing.
 */
export function amountRangeNarrows(range: AmountRange | undefined): boolean {
  return (
    range?.amountFrom !== undefined ||
    range?.amountTo !== undefined ||
    range?.amountDirection === "in" ||
    range?.amountDirection === "out"
  );
}

/** What the bounds compare: the signed amount, or its magnitude. */
function comparedAmountSql(
  amountSql: string,
  direction: AmountDirection | undefined,
): string {
  return direction === undefined ? amountSql : `ABS(${amountSql})`;
}

/** The sign `in` and `out` hold; nothing for the other two readings. */
function signSql(
  amountSql: string,
  direction: AmountDirection | undefined,
): string | undefined {
  if (direction === "in") return `${amountSql} > 0`;
  if (direction === "out") return `${amountSql} < 0`;
  return undefined;
}

/**
 * Apply the amount filter to a query, over whichever posting the caller reads
 * (`amountSql`: a split line's amount or the whole row's, which
 * `registerRangeReadsLines` decides). `paramPrefix` keeps a subquery's
 * parameter names apart from those of the query that embeds it.
 */
export function applyAmountRange<T extends object>(
  queryBuilder: SelectQueryBuilder<T>,
  amountSql: string,
  range: AmountRange,
  paramPrefix = "",
): void {
  const compared = comparedAmountSql(amountSql, range.amountDirection);
  const from = paramPrefix ? `${paramPrefix}AmountFrom` : "amountFrom";
  const to = paramPrefix ? `${paramPrefix}AmountTo` : "amountTo";

  if (range.amountFrom !== undefined) {
    queryBuilder.andWhere(`${compared} >= :${from}`, {
      [from]: range.amountFrom,
    });
  }
  if (range.amountTo !== undefined) {
    queryBuilder.andWhere(`${compared} <= :${to}`, { [to]: range.amountTo });
  }
  const sign = signSql(amountSql, range.amountDirection);
  if (sign !== undefined) queryBuilder.andWhere(sign);
}

/**
 * The same predicate for a raw statement, whose bounds are always bound (as
 * `NULL` when absent) at the placeholders named: `$4` and `$5`, say.
 */
export function amountRangeSql(
  amountSql: string,
  direction: AmountDirection | undefined,
  bounds: { readonly from: string; readonly to: string },
): string {
  const compared = comparedAmountSql(amountSql, direction);
  const sign = signSql(amountSql, direction);
  return [
    `(${bounds.from}::numeric IS NULL OR ${compared} >= ${bounds.from}::numeric)`,
    `(${bounds.to}::numeric IS NULL OR ${compared} <= ${bounds.to}::numeric)`,
    ...(sign === undefined ? [] : [sign]),
  ].join(" AND ");
}
