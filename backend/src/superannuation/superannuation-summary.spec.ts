import {
  assembleSuperannuationSummary,
  SummaryInput,
  SuperRoleCategories,
} from "./superannuation-summary";
import { superannuationYear } from "./superannuation-year";

/**
 * The summary's arithmetic (docs/specs/superannuation.md section 5), starting
 * from the spec's worked example.
 */
describe("assembleSuperannuationSummary", () => {
  const roles: SuperRoleCategories = {
    employer: "cat-employer",
    salarySacrifice: "cat-sacrifice",
    personalConcessional: null,
    nonConcessional: "cat-nonconc",
    fees: "cat-fees",
    insurance: "cat-insurance",
    tax: null,
  };
  const fund = (
    id: string,
    currencyCode = "AUD",
    preservationDate: string | null = null,
  ) => ({
    fundId: id,
    accountId: `acc-${id}`,
    accountName: `Fund ${id}`,
    currencyCode,
    preservationDate,
  });
  const base = (overrides: Partial<SummaryInput> = {}): SummaryInput => ({
    year: superannuationYear(2027),
    today: "2026-12-06",
    currencyCode: "AUD",
    concessionalCap: 32500,
    nonConcessionalCap: 130000,
    roles,
    funds: [fund("a")],
    categoryTotals: [],
    uncategorisedTransfers: [],
    ...overrides,
  });

  it("works the spec's example: room left, deductions as costs, transfers reported", () => {
    const summary = assembleSuperannuationSummary(
      base({
        categoryTotals: [
          { fundId: "a", categoryId: "cat-employer", amount: 18000 },
          { fundId: "a", categoryId: "cat-sacrifice", amount: 6000 },
          { fundId: "a", categoryId: "cat-fees", amount: -120 },
          { fundId: "a", categoryId: "cat-insurance", amount: -480 },
        ],
        uncategorisedTransfers: [{ fundId: "a", count: 1, amount: 5000 }],
      }),
    );
    const [a] = summary.funds;
    expect(a.amounts.employer).toBe(18000);
    expect(a.concessionalTotal).toBe(24000);
    expect(a.nonConcessionalTotal).toBe(0);
    expect(a.amounts.fees).toBe(120);
    expect(a.amounts.insurance).toBe(480);
    expect(a.deductionsTotal).toBe(600);
    expect(a.uncategorisedTransfersIn).toEqual({ count: 1, amount: 5000 });
    expect(summary.concessional).toEqual({
      cap: 32500,
      total: 24000,
      knownSubtotal: 24000,
      remaining: 8500,
      excludedAccountIds: [],
    });
    expect(summary.nonConcessional.remaining).toBe(130000);
    expect(summary.startDate).toBe("2026-07-01");
    expect(summary.endDate).toBe("2027-06-30");
  });

  it("names the roles nothing is counted for", () => {
    expect(assembleSuperannuationSummary(base()).unconfiguredRoles).toEqual([
      "personalConcessional",
      "tax",
    ]);
  });

  it("ignores a category no role names", () => {
    const summary = assembleSuperannuationSummary(
      base({
        categoryTotals: [{ fundId: "a", categoryId: "cat-other", amount: 999 }],
      }),
    );
    expect(summary.concessional.total).toBe(0);
    expect(summary.funds[0].deductionsTotal).toBe(0);
  });

  it("adds every fund's contributions against one cap and goes negative once over", () => {
    const summary = assembleSuperannuationSummary(
      base({
        funds: [fund("a"), fund("b")],
        categoryTotals: [
          { fundId: "a", categoryId: "cat-employer", amount: 20000.1 },
          { fundId: "b", categoryId: "cat-sacrifice", amount: 12500.2 },
        ],
      }),
    );
    expect(summary.concessional.total).toBe(32500.3);
    expect(summary.concessional.remaining).toBe(-0.3);
  });

  it("nets a refund against its own role", () => {
    const summary = assembleSuperannuationSummary(
      base({
        categoryTotals: [
          { fundId: "a", categoryId: "cat-fees", amount: 25 },
          { fundId: "a", categoryId: "cat-nonconc", amount: 1000 },
        ],
      }),
    );
    // A fee refund (positive) reduces the cost, here below zero.
    expect(summary.funds[0].amounts.fees).toBe(-25);
    expect(summary.nonConcessional.total).toBe(1000);
  });

  it("withholds a total a foreign-currency fund holds part of, and keeps the known part", () => {
    const summary = assembleSuperannuationSummary(
      base({
        funds: [fund("a"), fund("nz", "NZD")],
        categoryTotals: [
          { fundId: "a", categoryId: "cat-employer", amount: 10000 },
          { fundId: "nz", categoryId: "cat-employer", amount: 500 },
        ],
      }),
    );
    expect(summary.concessional).toEqual({
      cap: 32500,
      total: null,
      knownSubtotal: 10000,
      remaining: null,
      excludedAccountIds: ["acc-nz"],
    });
    // Nothing non-concessional anywhere: zero needs no rate.
    expect(summary.nonConcessional.total).toBe(0);
  });

  it("reads preservation against today, and an unset date as unknown", () => {
    const summary = assembleSuperannuationSummary(
      base({
        funds: [
          fund("a", "AUD", "2040-03-01"),
          fund("b", "AUD", "2026-12-06"),
          fund("c"),
        ],
      }),
    );
    expect(summary.funds.map((f) => f.preserved)).toEqual([true, false, null]);
  });
});
