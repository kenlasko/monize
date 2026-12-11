import { PAGINATION_MAX_LIMIT } from "../common/dto/pagination-query.dto";
import { DeletedTransactionsService } from "./deleted-transactions.service";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { requestContextStorage } from "../common/request-context";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const USER = "11111111-1111-4111-8111-111111111111";
const ACCOUNT = "33333333-3333-4333-8333-333333333333";

function rawRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    transaction_id: "55555555-5555-4555-8555-555555555555",
    account_id: ACCOUNT,
    account_name: "Chequing",
    transaction_date: "2026-02-10",
    amount: "-25.50000000",
    currency_code: "USD",
    payee_name: "Corner Shop",
    category_name: null,
    description: null,
    is_transfer: false,
    is_split: false,
    deleted_by: null,
    superseded: false,
    deleted_via: null,
    deleted_at: new Date("2026-03-01T10:00:00.000Z"),
    restored_at: null,
    total: "1",
    ...overrides,
  };
}

describe("DeletedTransactionsService", () => {
  function setup(rows: unknown[], counted?: unknown[]) {
    const { manager, dataSource } = createScopedDbMocks();
    manager.query
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce(counted ?? []);
    const service = new DeletedTransactionsService(dataSource as never);
    return { service, query: manager.query };
  }

  it("scopes to the caller, orders newest first and maps the row", async () => {
    const { service, query } = setup([rawRow()]);

    const result = await service.list(USER, {});

    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("user_id = $1");
    expect(sql).toContain("ORDER BY deleted_at DESC, id DESC");
    expect(sql).toContain("TO_CHAR(transaction_date, 'YYYY-MM-DD')");
    expect(params).toEqual([USER, 50, 0]);
    expect(result.data).toEqual([
      {
        id: "44444444-4444-4444-8444-444444444444",
        transactionId: "55555555-5555-4555-8555-555555555555",
        accountId: ACCOUNT,
        accountName: "Chequing",
        transactionDate: "2026-02-10",
        amount: -25.5,
        currencyCode: "USD",
        payeeName: "Corner Shop",
        categoryName: null,
        description: null,
        isTransfer: false,
        isSplit: false,
        deletedBy: null,
        deletedVia: null,
        deletedAt: "2026-03-01T10:00:00.000Z",
        restoredAt: null,
        superseded: false,
      },
    ]);
    expect(result.data[0]).not.toHaveProperty("snapshot");
    expect(result.pagination).toEqual({
      page: 1,
      limit: 50,
      total: 1,
      totalPages: 1,
      hasMore: false,
    });
  });

  it("reads isSplit from the snapshot, false when it does not say", async () => {
    const { service, query } = setup([rawRow({ is_split: true })]);

    const result = await service.list(USER, {});

    expect(query.mock.calls[0][0]).toContain("snapshot->>'is_split'");
    expect(result.data[0].isSplit).toBe(true);
  });

  it("returns the author's relation to the owner, never an id", async () => {
    const { service, query } = setup([
      rawRow({ deleted_by: "delegate", deleted_via: "mcp", total: "3" }),
      rawRow({ deleted_by: "self", deleted_via: "app", total: "3" }),
      rawRow({ deleted_by: "other", total: "3" }),
    ]);

    const result = await service.list(USER, {});

    expect(result.data.map((r) => r.deletedBy)).toEqual([
      "delegate",
      "self",
      "other",
    ]);
    expect(query.mock.calls[0][0]).toContain("deleted_by_kind AS deleted_by");
  });

  it("hides superseded rows unless asked", async () => {
    const hidden = setup([rawRow()]);
    await hidden.service.list(USER, {});
    expect(hidden.query.mock.calls[0][0]).toContain("superseded_by IS NULL");

    const shown = setup([rawRow({ superseded: true })]);
    const result = await shown.service.list(USER, { includeSuperseded: true });
    expect(shown.query.mock.calls[0][0]).not.toContain("superseded_by IS NULL");
    expect(result.data[0].superseded).toBe(true);
  });

  it("binds every filter as a parameter and matches the search as plain text", async () => {
    const { service, query } = setup([rawRow()]);

    await service.list(USER, {
      accountId: ACCOUNT,
      from: "2026-03-01",
      to: "2026-03-31",
      search: " 50%_off ",
      page: 3,
      limit: 20,
    });

    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("account_id = $2");
    expect(sql).toContain(
      "deleted_at >= ($3::date)::timestamp AT TIME ZONE $4",
    );
    expect(sql).toContain(
      "deleted_at < (($5::date + 1)::timestamp AT TIME ZONE $6)",
    );
    expect(sql).toContain("strpos(lower(payee_name), lower($7)) > 0");
    expect(sql).toContain("strpos(lower(category_name), lower($7)) > 0");
    expect(sql).toContain("strpos(lower(description), lower($7)) > 0");
    expect(sql).not.toContain("50%");
    expect(params).toEqual([
      USER,
      ACCOUNT,
      "2026-03-01",
      "UTC",
      "2026-03-31",
      "UTC",
      "50%_off",
      20,
      40,
    ]);
  });

  it("bounds the day range in the request's own time zone", async () => {
    const { service, query } = setup([rawRow()]);

    await requestContextStorage.run(
      { userId: USER, timezone: "America/Toronto" },
      () => service.list(USER, { from: "2026-03-01" }),
    );

    expect(query.mock.calls[0][1]).toEqual([
      USER,
      "2026-03-01",
      "America/Toronto",
      50,
      0,
    ]);
  });

  it("serves the caller's page size past the old 200 cap (#2993)", async () => {
    const { service, query } = setup([rawRow()]);

    await service.list(USER, { limit: 100000 });

    expect(query.mock.calls[0][1].slice(-2)).toEqual([100000, 0]);
  });

  it("clamps a page size past the ceiling to PAGINATION_MAX_LIMIT", async () => {
    const { service, query } = setup([rawRow()]);

    await service.list(USER, { limit: PAGINATION_MAX_LIMIT + 1 });

    expect(query.mock.calls[0][1].slice(-2)).toEqual([PAGINATION_MAX_LIMIT, 0]);
  });

  it("counts the filter itself for a page past the end", async () => {
    const { service, query } = setup([], [{ total: "7" }]);

    const result = await service.list(USER, { page: 9, limit: 10 });

    expect(result.data).toEqual([]);
    expect(result.pagination).toMatchObject({
      page: 9,
      total: 7,
      totalPages: 1,
    });
    expect(query.mock.calls[1][1]).toEqual([USER]);
  });

  it("answers an empty first page without a second query", async () => {
    const { service, query } = setup([]);

    const result = await service.list(USER, {});

    expect(result.pagination.total).toBe(0);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
