import { ReportCurrencyService } from "../built-in-reports/report-currency.service";
import { FxConversion } from "../common/fx-conversion";
import { RetirementPlansService } from "./retirement-plans.service";
import {
  loadRetirementPlanSummaries,
  loadRetirementPlanYears,
} from "./retirement-plan-summaries";
import type { RetirementPlanRow } from "./retirement-plan-row";
import {
  loadCategoryParents,
  loadRetirementPlanRows,
} from "./retirement-plan-rows";
import type { RetirementPlanProjectionsService } from "../retirement-plan-projections/retirement-plan-projections.service";
import type { ScheduledPlanLeg } from "../retirement-plan-projections/scheduled-plan-legs";
import { loadPlanViews, RetirementPlanView } from "./retirement-plan-view";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("./retirement-plan-rows", () => ({
  ...jest.requireActual("./retirement-plan-rows"),
  loadRetirementPlanRows: jest.fn(),
  loadCategoryParents: jest.fn(),
}));
jest.mock("./retirement-plan-view", () => ({
  ...jest.requireActual("./retirement-plan-view"),
  loadPlanViews: jest.fn(),
}));

const USER = "11111111-1111-4111-8111-111111111111";
const loadRows = loadRetirementPlanRows as jest.Mock;
const loadViews = loadPlanViews as jest.Mock;
const loadParents = loadCategoryParents as jest.Mock;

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
  const projections: Pick<
    jest.Mocked<RetirementPlanProjectionsService>,
    "scheduledContributions"
  > = {
    scheduledContributions: jest.fn(),
  };
  const sources = {
    currency: currency as unknown as ReportCurrencyService,
    projections: projections as unknown as RetirementPlanProjectionsService,
  };
  const run = (taxYear: number | undefined, today = "2026-06-15") =>
    loadRetirementPlanSummaries(
      dataSource as never,
      sources,
      USER,
      taxYear,
      today,
    );

  const row = (date: string, amount = "100", kindId: string | null = "kind") =>
    ({
      transactionId: `t-${date}-${amount}`,
      splitId: null,
      accountId: "acc",
      date,
      amount,
      transferIn: true,
      kindId,
      currency_code: "CAD",
      tx_date: null,
      own_rate: null,
      otherLeg: null,
    }) satisfies RetirementPlanRow;

  beforeEach(() => {
    jest.clearAllMocks();
    manager.findOne.mockResolvedValue(null);
    currency.buildConverter.mockResolvedValue((amount: number) =>
      FxConversion.identity(amount),
    );
    currency.getReportPlaces.mockResolvedValue(2);
    loadRows.mockResolvedValue([]);
    loadParents.mockResolvedValue(new Map());
    projections.scheduledContributions.mockResolvedValue({
      legs: [],
      schedules: [],
    });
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

    const earlier = row("2024-06-01");
    const asked = row("2026-06-01");
    loadRows.mockResolvedValue([earlier, asked]);

    await run(2026);

    // 2030 is after the year and never extends the range.
    expect(loadRows.mock.calls[0][4]).toEqual({
      startDate: "2024-03-02",
      endDate: "2027-03-01",
    });
    // The year asked for fetches a missing rate; the history before it is
    // never backfilled from a provider while a person waits.
    expect(currency.buildConverter.mock.calls).toEqual([
      [[asked], "CAD"],
      [[earlier], "CAD", { fetchMissing: false }],
    ]);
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
    expect(currency.buildConverter).toHaveBeenCalledWith([], "USD");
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

  describe("loadRetirementPlanYears", () => {
    const years = (today = "2026-06-15") =>
      loadRetirementPlanYears(dataSource as never, sources, USER, today);

    it("lists every year from the first contribution to the current one, newest first, from one read", async () => {
      loadViews.mockResolvedValue([plan({ name: "RRSP" })]);
      // 2023-02-01 is plan year 2022; 2024 and 2025 have nothing.
      loadRows.mockResolvedValue([
        row("2023-02-01", "50"),
        row("2023-06-01", "70"),
        row("2026-06-01", "90"),
      ]);

      const [answer] = await years();

      expect(answer).toMatchObject({ planId: "plan-RRSP", currentYear: 2026 });
      expect(answer.years.map((s) => [s.taxYear, s.kinds[0].total])).toEqual([
        [2026, 90],
        [2025, 0],
        [2024, 0],
        [2023, 70],
        [2022, 50],
      ]);
      expect(loadRows).toHaveBeenCalledTimes(1);
      expect(loadRows.mock.calls[0][4]).toEqual({
        startDate: "1900-03-02",
        endDate: "2101-03-01",
      });
    });

    it("does not go back for a transfer no kind counted, but lists a past year with only a figure", async () => {
      loadViews.mockResolvedValue([
        plan({
          name: "RRSP",
          limits: [
            {
              id: "lim",
              name: "Limit",
              position: 0,
              roomMode: "CUMULATIVE",
              years: [
                { taxYear: 2020, amount: 1000 },
                { taxYear: 2026, amount: 1000 },
              ],
            },
          ],
        }),
      ]);
      loadRows.mockResolvedValue([row("2021-06-01", "80", null)]);

      const [answer] = await years();

      // 2021 holds a contribution no kind counted, so it is not listed; 2020 is.
      expect(answer.years.map((s) => s.taxYear)).toEqual([2026, 2020]);
      // The room still says which years of the span have no figure.
      expect(answer.years[0].limits[0].missingYears).toEqual([
        2021, 2022, 2023, 2024, 2025,
      ]);
    });

    it("adds a later year that has a contribution or a figure, and only that year", async () => {
      loadViews.mockResolvedValue([
        plan({
          name: "RRSP",
          limits: [
            {
              id: "lim",
              name: "Limit",
              position: 0,
              roomMode: "TOTAL",
              years: [{ taxYear: 2029, amount: 1000 }],
            },
          ],
        }),
      ]);
      loadRows.mockResolvedValue([row("2027-06-01")]);

      const [answer] = await years();

      expect(answer.years.map((s) => s.taxYear)).toEqual([2029, 2027, 2026]);
    });

    it("fetches a missing rate for the current year only", async () => {
      loadViews.mockResolvedValue([plan({ name: "RRSP" })]);
      const earlier = row("2023-06-01");
      const current = row("2026-06-01");
      loadRows.mockResolvedValue([earlier, current]);
      currency.buildConverter.mockImplementation(
        async (rows) => (amount) =>
          rows.includes(earlier) ? null : FxConversion.identity(amount),
      );

      const [answer] = await years();

      expect(currency.buildConverter.mock.calls).toEqual([
        [[current], "CAD"],
        [[earlier], "CAD", { fetchMissing: false }],
      ]);
      const totals = new Map(
        answer.years.map((s) => [s.taxYear, s.kinds[0].total]),
      );
      expect(totals.get(2026)).toBe(100);
      expect(totals.get(2023)).toBeNull();
    });

    it("answers the current year alone for a plan with no accounts", async () => {
      loadViews.mockResolvedValue([plan({ name: "Empty", accounts: [] })]);

      const [answer] = await years("2027-02-10");

      expect(loadRows).not.toHaveBeenCalled();
      expect(answer.currentYear).toBe(2026);
      expect(answer.years.map((s) => s.taxYear)).toEqual([2026]);
    });
  });

  describe("the current plan year's projection", () => {
    const scheduledLeg = (
      over: Partial<ScheduledPlanLeg> = {},
    ): ScheduledPlanLeg => ({
      scheduledTransactionId: "st-1",
      dueDate: "2026-07-15",
      planAccountId: "acc",
      amount: 500,
      currencyCode: "CAD",
      categoryId: "cat",
      payeeId: null,
      transferIn: true,
      scheduleSign: -1,
      followsBase: true,
      ...over,
    });

    beforeEach(() => {
      projections.scheduledContributions.mockResolvedValue({
        legs: [
          scheduledLeg(),
          scheduledLeg({ dueDate: "2026-08-15" }),
          scheduledLeg({ scheduledTransactionId: "st-2", categoryId: "other" }),
        ],
        schedules: [
          {
            scheduledTransactionId: "st-1",
            name: "RRSP top-up",
            payeeName: null,
            accountId: "chequing",
            transferAccountId: "acc",
            frequency: "MONTHLY",
            amountEditable: true,
          },
          {
            scheduledTransactionId: "st-2",
            name: "Other",
            payeeName: null,
            accountId: "chequing",
            transferAccountId: "acc",
            frequency: "MONTHLY",
            amountEditable: true,
          },
        ],
      });
    });

    it("projects the current year's window, matching each leg to a kind as a posted row is", async () => {
      loadViews.mockResolvedValue([plan({ name: "RRSP" })]);
      loadRows.mockResolvedValue([row("2026-04-01", "1000")]);

      const [summary] = await run(undefined);

      expect(projections.scheduledContributions).toHaveBeenCalledWith(
        USER,
        [{ id: "a1", accountId: "acc", validFrom: null, validTo: null }],
        { from: "2026-03-02", through: "2027-03-01" },
      );
      expect(summary.projection).toMatchObject({
        from: "2026-03-02",
        through: "2027-03-01",
        kinds: [{ kindId: "kind", projected: 1000 }],
        limits: [
          {
            limitId: "lim",
            projected: 1000,
            projectedUsed: 2000,
            projectedRemaining: 16400,
          },
        ],
      });
      // The second schedule's category matches no kind: listed, counted nowhere.
      expect(
        summary.projection!.schedules.map((s) => [
          s.scheduledTransactionId,
          s.kindId,
          s.total,
          s.suggestion?.perOccurrence ?? null,
        ]),
      ).toEqual([
        // Both fall on 15 July first, so by name.
        ["st-2", null, 500, null],
        ["st-1", "kind", 1000, 8700],
      ]);
      // The legs convert at today's rate.
      expect(currency.buildConverter).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            currency_code: "CAD",
            tx_date: "2026-06-15",
          }),
        ]),
        "CAD",
      );
    });

    it("is absent for a year other than the current one", async () => {
      loadViews.mockResolvedValue([plan({ name: "RRSP" })]);

      const [summary] = await run(2025);

      expect(summary.projection).toBeNull();
      expect(projections.scheduledContributions).not.toHaveBeenCalled();
    });

    it("rides on the current year alone in the list of years", async () => {
      loadViews.mockResolvedValue([plan({ name: "RRSP" })]);
      loadRows.mockResolvedValue([row("2025-06-01", "10")]);

      const [answer] = await loadRetirementPlanYears(
        dataSource as never,
        sources,
        USER,
        "2026-06-15",
      );

      expect(
        answer.years.map((s) => [s.taxYear, s.projection !== null]),
      ).toEqual([
        [2026, true],
        [2025, false],
      ]);
      expect(projections.scheduledContributions).toHaveBeenCalledTimes(1);
    });
  });

  it("is what RetirementPlansService.getSummaries returns, for the given today", async () => {
    loadViews.mockResolvedValue([plan({ name: "RRSP" })]);
    const service = new RetirementPlansService(
      dataSource as never,
      sources.currency,
      sources.projections,
    );

    const given = await service.getSummaries(USER, undefined, "2027-02-10");
    const forced = await service.getSummaries(USER, 2025, "2027-02-10");

    expect(given[0].taxYear).toBe(2026);
    expect(forced[0].taxYear).toBe(2025);
  });
});
