import { EntityManager } from "typeorm";
import { queryMonthlyCategorySpent } from "./budget-monthly-spending.util";
import { queryCategorySpendingBuckets } from "./budget-spending.util";
import { BudgetCategory } from "./entities/budget-category.entity";
import { requestContextStorage } from "../common/request-context";

jest.mock("./budget-spending.util", () => ({
  ...jest.requireActual("./budget-spending.util"),
  queryCategorySpendingBuckets: jest.fn(),
}));

describe("queryMonthlyCategorySpent", () => {
  const m = { getRepository: jest.fn().mockReturnValue({}) };
  const bcs = [{ categoryId: "cat-1", budgetId: "b-1" }] as BudgetCategory[];
  const buckets = queryCategorySpendingBuckets as jest.MockedFunction<
    typeof queryCategorySpendingBuckets
  >;

  beforeEach(() => {
    buckets.mockReset();
    buckets.mockResolvedValue({ currency: "USD", buckets: new Map() });
  });

  // Window passed to the query when "now" falls in the given request zone (#2365).
  const windowAt = async (now: string, timezone?: string) => {
    jest.useFakeTimers({ now: new Date(now) });
    try {
      await requestContextStorage.run({ userId: "user-1", timezone }, () =>
        queryMonthlyCategorySpent(m as unknown as EntityManager, "user-1", bcs),
      );
      const [, , , , first, last] = buckets.mock.calls[0];
      return { first, last };
    } finally {
      jest.useRealTimers();
    }
  };

  it("reads the 12 months before the user's month ahead of UTC", async () => {
    // 20:00Z on 03-31 is already 2026-04-01 in Auckland.
    expect(await windowAt("2026-03-31T20:00:00Z", "Pacific/Auckland")).toEqual({
      first: "2025-04-01",
      last: "2026-03-31",
    });
  });

  it("reads the 12 months before the user's month behind UTC", async () => {
    // 03:00Z on 04-01 is still 2026-03-31 in Los Angeles.
    expect(
      await windowAt("2026-04-01T03:00:00Z", "America/Los_Angeles"),
    ).toEqual({ first: "2025-03-01", last: "2026-02-28" });
  });

  it("leaves a float line out of the read: it has no category history", async () => {
    const lines = [
      ...bcs,
      { categoryId: null, budgetId: "b-1", isFloat: true },
    ] as BudgetCategory[];
    await queryMonthlyCategorySpent(
      m as unknown as EntityManager,
      "user-1",
      lines,
    );
    expect(buckets.mock.calls[0][3]).toEqual(bcs);
  });

  it("reads the 12 months before the UTC month when no zone is set", async () => {
    expect(await windowAt("2026-06-15T12:00:00Z")).toEqual({
      first: "2025-06-01",
      last: "2026-05-31",
    });
  });
});
