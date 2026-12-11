import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { BadRequestException } from "@nestjs/common";
import { IsInt, IsOptional, Max, Min } from "class-validator";
import { tr } from "../../i18n/translate";

/**
 * Standard pagination envelope for paginated list responses.
 *
 * Endpoints that page over entity lists should return `{ data, pagination }`
 * (plus any per-endpoint extras such as `startingBalance`). Compute the
 * envelope via `buildPaginationMeta()` so the math is consistent everywhere.
 */
export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface PaginatedResult<T> {
  data: T[];
  pagination: PaginationMeta;
}

/**
 * The largest page any paged list serves (issue #2993). A caller picks its own
 * page size up to this; a larger `limit` is refused with a 400, never clamped.
 *
 * It is a real ceiling, not a policy number: a joined listing paged with
 * TypeORM's `skip`/`take` (`GET /transactions`, `GET /investment-transactions`)
 * fetches a page with one bind parameter per row id, and PostgreSQL takes at
 * most 65,535 per statement, so a page near that size is a 500. One request
 * also hydrates every row it returns in memory. Read a longer history by
 * walking the pages.
 */
export const PAGINATION_MAX_LIMIT = 10000;
export const PAGINATION_DEFAULT_LIMIT = 50;

/**
 * The largest page number accepted: past it the offset `(page - 1) * limit`
 * would leave the integers JavaScript holds exactly (and, further on,
 * PostgreSQL's bigint), a 500. A larger page is refused with a 400, as a
 * larger `limit` is: by `@Max` on the DTOs and {@link assertPageWithinMax} in
 * the controllers that parse `page` by hand. {@link clampPagination} also
 * clamps it, so a caller that skipped the check still cannot overflow.
 */
export const PAGINATION_MAX_PAGE = Math.floor(
  Number.MAX_SAFE_INTEGER / PAGINATION_MAX_LIMIT,
);

/** Swagger text for a `limit` parameter that pages through {@link clampPagination}. */
export const PAGINATION_LIMIT_DESCRIPTION = `Number of items per page, from 1 to ${PAGINATION_MAX_LIMIT} (default: ${PAGINATION_DEFAULT_LIMIT})`;

/**
 * Mixin DTO for endpoints that accept `?page=` and `?limit=`. Endpoints can
 * extend this class to inherit consistent validation and Swagger annotations.
 *
 * `page` defaults to 1, `limit` defaults to {@link PAGINATION_DEFAULT_LIMIT},
 * and the caller-provided values are clamped via {@link clampPagination}.
 */
export class PaginationQueryDto {
  @ApiPropertyOptional({
    description: "1-based page number",
    minimum: 1,
    maximum: PAGINATION_MAX_PAGE,
    default: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGINATION_MAX_PAGE)
  page?: number;

  @ApiPropertyOptional({
    description: PAGINATION_LIMIT_DESCRIPTION,
    minimum: 1,
    maximum: PAGINATION_MAX_LIMIT,
    default: PAGINATION_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGINATION_MAX_LIMIT)
  limit?: number;
}

function assertWithin(param: "page" | "limit", value: number, max: number) {
  if (value > max) {
    throw new BadRequestException(
      tr(
        "errors.params.mustNotExceed",
        `The value of "${param}" must not exceed ${max}`,
        { param, max },
      ),
    );
  }
}

/**
 * Refuse a `?limit=` past {@link PAGINATION_MAX_LIMIT}, for a controller that
 * parses the raw string itself rather than through {@link PaginationQueryDto}.
 */
export function assertPageLimitWithinMax(limit: number): void {
  assertWithin("limit", limit, PAGINATION_MAX_LIMIT);
}

/**
 * Refuse a `?page=` past {@link PAGINATION_MAX_PAGE}, for a controller that
 * parses the raw string itself rather than through {@link PaginationQueryDto}.
 */
export function assertPageWithinMax(page: number): void {
  assertWithin("page", page, PAGINATION_MAX_PAGE);
}

/**
 * Clamp caller-supplied pagination inputs into safe defaults. Returns the
 * safe `page`, `limit`, and `skip` (offset) values to use for the query.
 *
 * - `page` is clamped between 1 and {@link PAGINATION_MAX_PAGE}.
 * - `limit` is clamped between 1 and {@link PAGINATION_MAX_LIMIT} (or a
 *   caller-specified `maxLimit`, for a list whose rows are costly to build).
 * - Missing values fall back to defaults.
 */
export function clampPagination(
  page: number | undefined,
  limit: number | undefined,
  options: { defaultLimit?: number; maxLimit?: number } = {},
): { page: number; limit: number; skip: number } {
  const defaultLimit = options.defaultLimit ?? PAGINATION_DEFAULT_LIMIT;
  const maxLimit = options.maxLimit ?? PAGINATION_MAX_LIMIT;
  const safePage = Math.min(
    PAGINATION_MAX_PAGE,
    Math.max(1, Math.floor(page ?? 1)),
  );
  const requested = Math.floor(limit ?? defaultLimit);
  const safeLimit = Math.min(maxLimit, Math.max(1, requested));
  return { page: safePage, limit: safeLimit, skip: (safePage - 1) * safeLimit };
}

/**
 * Build the `{ page, limit, total, totalPages, hasMore }` envelope from a
 * paginated query's `total` count. Always pair with {@link clampPagination}
 * so the inputs are safe.
 */
export function buildPaginationMeta(
  page: number,
  limit: number,
  total: number,
): PaginationMeta {
  const safeTotal = Math.max(0, total);
  const totalPages = safeTotal === 0 ? 0 : Math.ceil(safeTotal / limit);
  return {
    page,
    limit,
    total: safeTotal,
    totalPages,
    hasMore: totalPages > 0 && page < totalPages,
  };
}
