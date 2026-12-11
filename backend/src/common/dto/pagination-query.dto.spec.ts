import { BadRequestException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import {
  assertPageLimitWithinMax,
  assertPageWithinMax,
  buildPaginationMeta,
  clampPagination,
  PAGINATION_DEFAULT_LIMIT,
  PAGINATION_MAX_LIMIT,
  PAGINATION_MAX_PAGE,
  PaginationQueryDto,
} from "./pagination-query.dto";

describe("clampPagination", () => {
  it("returns defaults for undefined inputs", () => {
    expect(clampPagination(undefined, undefined)).toEqual({
      page: 1,
      limit: PAGINATION_DEFAULT_LIMIT,
      skip: 0,
    });
  });

  it("clamps page to at least 1", () => {
    expect(clampPagination(0, 10).page).toBe(1);
    expect(clampPagination(-5, 10).page).toBe(1);
  });

  it("clamps limit to at least 1", () => {
    expect(clampPagination(1, 0).limit).toBe(1);
    expect(clampPagination(1, -10).limit).toBe(1);
  });

  it("serves a page size of the caller's choosing past the old 200 cap (#2993)", () => {
    expect(clampPagination(1, 1000).limit).toBe(1000);
    expect(clampPagination(3, 5000)).toEqual({
      page: 3,
      limit: 5000,
      skip: 10000,
    });
  });

  it("clamps a page past PAGINATION_MAX_PAGE so the offset stays an exact integer", () => {
    const clamped = clampPagination(1e20, PAGINATION_MAX_LIMIT);

    expect(clamped.page).toBe(PAGINATION_MAX_PAGE);
    expect(Number.isSafeInteger(clamped.skip)).toBe(true);
  });

  it("keeps the offset of the last page at the largest page size exact", () => {
    expect(
      Number.isSafeInteger(
        clampPagination(PAGINATION_MAX_PAGE, PAGINATION_MAX_LIMIT).skip,
      ),
    ).toBe(true);
  });

  it("stays below the 65,535 bind parameters a TypeORM-paged list spends one per row on", () => {
    expect(PAGINATION_MAX_LIMIT).toBeLessThan(65535);
  });

  it("clamps a page size past the ceiling to PAGINATION_MAX_LIMIT", () => {
    expect(clampPagination(1, PAGINATION_MAX_LIMIT + 1).limit).toBe(
      PAGINATION_MAX_LIMIT,
    );
    expect(clampPagination(1, 1e23).limit).toBe(PAGINATION_MAX_LIMIT);
  });

  it("honors caller-supplied maxLimit", () => {
    expect(clampPagination(1, 1000, { maxLimit: 25 }).limit).toBe(25);
  });

  it("honors caller-supplied defaultLimit", () => {
    expect(clampPagination(2, undefined, { defaultLimit: 30 })).toEqual({
      page: 2,
      limit: 30,
      skip: 30,
    });
  });

  it("computes skip from page and limit", () => {
    expect(clampPagination(3, 20).skip).toBe(40);
  });

  it("floors fractional inputs", () => {
    expect(clampPagination(2.7, 10.9)).toEqual({
      page: 2,
      limit: 10,
      skip: 10,
    });
  });
});

describe("buildPaginationMeta", () => {
  it("computes a typical mid-list page", () => {
    expect(buildPaginationMeta(2, 10, 47)).toEqual({
      page: 2,
      limit: 10,
      total: 47,
      totalPages: 5,
      hasMore: true,
    });
  });

  it("returns hasMore=false on the last page", () => {
    expect(buildPaginationMeta(5, 10, 47).hasMore).toBe(false);
  });

  it("handles empty result sets", () => {
    expect(buildPaginationMeta(1, 10, 0)).toEqual({
      page: 1,
      limit: 10,
      total: 0,
      totalPages: 0,
      hasMore: false,
    });
  });

  it("normalizes negative totals to 0", () => {
    expect(buildPaginationMeta(1, 10, -5).total).toBe(0);
  });
});

describe("assertPageLimitWithinMax", () => {
  it("accepts a page size up to PAGINATION_MAX_LIMIT", () => {
    expect(() => assertPageLimitWithinMax(5000)).not.toThrow();
    expect(() => assertPageLimitWithinMax(PAGINATION_MAX_LIMIT)).not.toThrow();
  });

  it("refuses a page size past PAGINATION_MAX_LIMIT, naming the ceiling", () => {
    expect(() => assertPageLimitWithinMax(PAGINATION_MAX_LIMIT + 1)).toThrow(
      new BadRequestException(
        `The value of "limit" must not exceed ${PAGINATION_MAX_LIMIT}`,
      ),
    );
  });
});

describe("PaginationQueryDto", () => {
  const check = (raw: Record<string, unknown>) =>
    validate(plainToInstance(PaginationQueryDto, raw));

  it("accepts a page size of the caller's choosing up to the ceiling (#2993)", async () => {
    expect(await check({ limit: "5000" })).toEqual([]);
    expect(await check({ limit: String(PAGINATION_MAX_LIMIT) })).toEqual([]);
  });

  it.each([
    [
      "a page size past the ceiling",
      { limit: String(PAGINATION_MAX_LIMIT + 1) },
    ],
    [
      "a page past PAGINATION_MAX_PAGE",
      { page: String(PAGINATION_MAX_PAGE + 1) },
    ],
    ["a page size below one", { limit: "0" }],
  ])("refuses %s", async (_name, raw) => {
    expect((await check(raw)).length).toBeGreaterThan(0);
  });
});

describe("assertPageWithinMax", () => {
  it("accepts a page up to PAGINATION_MAX_PAGE", () => {
    expect(() => assertPageWithinMax(PAGINATION_MAX_PAGE)).not.toThrow();
  });

  it("refuses a page past PAGINATION_MAX_PAGE, naming the ceiling", () => {
    expect(() => assertPageWithinMax(PAGINATION_MAX_PAGE + 1)).toThrow(
      new BadRequestException(
        `The value of "page" must not exceed ${PAGINATION_MAX_PAGE}`,
      ),
    );
  });
});
