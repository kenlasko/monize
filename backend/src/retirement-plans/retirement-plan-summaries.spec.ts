import { ReportCurrencyService } from "../built-in-reports/report-currency.service";
import { FxConversion } from "../common/fx-conversion";
import { RetirementPlansService } from "./retirement-plans.service";
import { loadRetirementPlanSummaries } from "./retirement-plan-summaries";
import { loadRetirementPlanRows } from "./retirement-plan-rows";
import { loadPlanViews, RetirementPlanView } from "./retirement-plan-view";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("./retirement-plan-rows");
jest.mock("./retirement-plan-view", () => ({
  ...jest.requireActual("./retirement-plan-view"),
  loadPlanViews: jest.fn(),
}));

const USER = "11111111-1111-4111-8111-111111111111";
const loadRows = loadRetirementPlanRows as jest.Mock;
const loadViews = loadPlanViews as jest.Mock;

/** An RRSP-shaped plan: default 1 March of the next year, one TOTAL limit. */
function plan(
  over: Partial<RetirementPlanView> & { name: string },
): RetirementPlanView {
  return {
    id: `plan-${over.name}`,
    holderName: null,
    currencyCode: "CAD",
    deadlineMonth: 3,
    deadlineDay: 1,
    deadlineYearOffset: 1,
    accounts: [{ id: "a1", accountId: "acc", validFrom: null, validTo: null }],
    limits: [
      {
        id: "lim",
        name: "Limit",
        position: 0,
        roomMode: "TOTAL",
        years: [{ taxYear: 2026, amount: 18400 }],
      },
    ],
    kinds: [
      {
        id: "kind",
        name: "Personal",
        position: 0,
        limitId: "lim",
        categoryId: "cat",
        payeeId: null,
        matchTransfersIn: false,
        taxTreatment: null,
        taxFormId: null,
        taxFormLineId: null,
        taxFormCopy: null,
      },
    ],
    years: [],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...over,
  };
}

describe("loadRetirementPlanSummaries", () => {
  const manager = {
    findOne: jest.fn(),
  };
  const dataSource = {
    transaction: jest.fn(async (fn: (m: unknown) => unknown) => fn(manager)),
  };
  const currency: Pick<
    jest.Mocked<ReportCurrencyService>,
    "buildConverter" | "getReportPlaces"
  > = {
    buildConverter: jest.fn(),
    getReportPlaces: jest.fn(),
  };
  const run = (taxYear: number | undefined, today = "2026-06-15") =>
    loadRetirementPlanSummaries(
      dataSource as never,
      currency as unknown as ReportCurrencyService,
      USER,
      taxYear,
      today,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    manager.findOne.mockResolvedValue(null);
    currency.buildConverter.mockResolvedValue((amount: number) =>
      FxConversion.identity(amount),
    );
    currency.getReportPlaces.mockResolvedValue(2);
    loadRows.mockResolvedValue([]);
  });

  it("defaults each plan to the plan year today falls in", async () => {
    loadViews.mockResolvedValue([
      plan({
        name: "Calendar",
        deadlineMonth: 12,
        deadlineDay: 31,
        deadlineYearOffset: 0,
      }),
      plan({ name: "RRSP" }),
    ]);

    // 2027-02-10 is calendar 2027 but RRSP plan year 2026 (deadline 1 Mar 2027).
    const result = await run(undefined, "2027-02-10");

    expect(result.map((s) => [s.name, s.taxYear])).toEqual([
      ["Calendar", 2027],
      ["RRSP", 2026],
    ]);
    expect(loadRows.mock.calls.map((c) => c[4])).toEqual([
      { startDate: "2027-01-01", endDate: "2027-12-31" },
      { startDate: "2026-03-02", endDate: "2027-03-01" },
    ]);
  });

  it("applies a given year to every plan", async () => {
    loadViews.mockResolvedValue([
      plan({
        name: "A",
        deadlineMonth: 12,
        deadlineDay: 31,
        deadlineYearOffset: 0,
      }),
      plan({ name: "B" }),
    ]);

    const result = await run(2025, "2027-02-10");

    expect(result.map((s) => s.taxYear)).toEqual([2025, 2025]);
    expect(loadRows.mock.calls.map((c) => c[4])).toEqual([
      { startDate: "2025-01-01", endDate: "2025-12-31" },
      { startDate: "2025-03-02", endDate: "2026-03-01" },
    ]);
  });

  it("starts a CUMULATIVE plan's rows at its earliest figure's window", async () => {
    loadViews.mockResolvedValue([
      plan({
        name: "Cumulative",
        limits: [
          {
            id: "lim",
            name: "Limit",
            position: 0,
            roomMode: "CUMULATIVE",
            years: [
              { taxYear: 2024, amount: 1000 },
              { taxYear: 2026, amount: 1000 },
              { taxYear: 2030, amount: 1000 },
            ],
          },
        ],
      }),
    ]);

    await run(2026);

    // 2030 is after the year and never extends the range.
    expect(loadRows.mock.calls[0][4]).toEqual({
      startDate: "2024-03-02",
      endDate: "2027-03-01",
    });
    // A read reaching back years never backfills that history from a
    // provider while a person waits.
    expect(currency.buildConverter).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      { fetchMissing: false },
    );
  });

  it("does not extend the range for a TOTAL limit's earlier figure", async () => {
    loadViews.mockResolvedValue([
      plan({
        name: "Total",
        limits: [
          {
            id: "lim",
            name: "Limit",
            position: 0,
            roomMode: "TOTAL",
            years: [{ taxYear: 2020, amount: 1000 }],
          },
        ],
      }),
    ]);

    await run(2026);

    expect(loadRows.mock.calls[0][4].startDate).toBe("2026-03-02");
  });

  it("reads a plan with no accounts as zeros without loading rows", async () => {
    loadViews.mockResolvedValue([plan({ name: "Empty", accounts: [] })]);

    const [summary] = await run(2026);

    expect(loadRows).not.toHaveBeenCalled();
    expect(summary.kinds[0]).toMatchObject({ total: 0, transactionCount: 0 });
    expect(summary.limits[0]).toMatchObject({ used: 0, remaining: 18400 });
  });

  it("loads rows in the plan's currency and converts at its places", async () => {
    loadViews.mockResolvedValue([
      plan({ name: "USD plan", currencyCode: "USD" }),
    ]);

    await run(2026);

    expect(loadRows.mock.calls[0][5]).toBe("USD");
    // A one-year read fetches a missing rate, as the Tax Summary does.
    expect(currency.buildConverter).toHaveBeenCalledWith([], "USD", undefined);
    expect(currency.getReportPlaces).toHaveBeenCalledWith("USD");
  });

  it("marks a window aligned from the owner's tax-year start", async () => {
    loadViews.mockResolvedValue([
      plan({
        name: "Cal",
        deadlineMonth: 12,
        deadlineDay: 31,
        deadlineYearOffset: 0,
      }),
    ]);

    expect((await run(2026))[0].window.aligned).toBe(true);

    manager.findOne.mockResolvedValue({
      taxYearStartMonth: 4,
      taxYearStartDay: 6,
    });
    expect((await run(2026))[0].window.aligned).toBe(false);
  });

  it("flags a kind with nothing to match as not tracked", async () => {
    const p = plan({ name: "P" });
    p.kinds = [{ ...p.kinds[0], categoryId: null }];
    loadViews.mockResolvedValue([p]);

    const [summary] = await run(2026);

    expect(summary.kinds[0].tracked).toBe(false);
  });

  it("is what RetirementPlansService.getSummaries returns, for the given today", async () => {
    loadViews.mockResolvedValue([plan({ name: "RRSP" })]);
    const service = new RetirementPlansService(
      dataSource as never,
      currency as unknown as ReportCurrencyService,
    );

    const given = await service.getSummaries(USER, undefined, "2027-02-10");
    const forced = await service.getSummaries(USER, 2025, "2027-02-10");

    expect(given[0].taxYear).toBe(2026);
    expect(forced[0].taxYear).toBe(2025);
  });
});
