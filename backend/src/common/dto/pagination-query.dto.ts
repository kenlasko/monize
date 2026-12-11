import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsOptional, Min } from "class-validator";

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
 * A caller sets its own page size: any positive integer is accepted (issue
 * #2993). This ceiling is not a policy cap and nothing is refused for passing
 * it; {@link clampPagination} clamps a larger request to it, and the
 * envelope's `limit` reports the size actually used, so a client still pages
 * correctly. It sits far past any personal ledger and keeps the offset
 * `(page - 1) * limit` an exact integer the database accepts.
 */
export const PAGINATION_MAX_LIMIT = 1_000_000;
export const PAGINATION_DEFAULT_LIMIT = 50;

/** Swagger text for a `limit` parameter that pages through {@link clampPagination}. */
export const PAGINATION_LIMIT_DESCRIPTION = `Number of items per page: any positive integer (default: ${PAGINATION_DEFAULT_LIMIT}). A request past ${PAGINATION_MAX_LIMIT} is served at ${PAGINATION_MAX_LIMIT}; the response's pagination.limit is the size used.`;

/**
 * Mixin DTO for endpoints that accept `?page=` and `?limit=`. Endpoints can
 * extend this class to inherit consistent validation and Swagger annotations.
 *
 * `page` defaults to 1, `limit` defaults to {@link PAGINATION_DEFAULT_LIMIT},
 * and the caller-provided values are clamped via {@link clampPagination}.
 * `limit` has no `@Max`: the page size is the caller's choice.
 */
export class PaginationQueryDto {
  @ApiPropertyOptional({
    description: "1-based page number",
    minimum: 1,
    default: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: PAGINATION_LIMIT_DESCRIPTION,
    minimum: 1,
    default: PAGINATION_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}

/**
 * Clamp caller-supplied pagination inputs into safe defaults. Returns the
 * safe `page`, `limit`, and `skip` (offset) values to use for the query.
 *
 * - `page` is clamped to at least 1.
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
  const safePage = Math.max(1, Math.floor(page ?? 1));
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
