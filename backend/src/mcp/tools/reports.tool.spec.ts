import { BadRequestException } from "@nestjs/common";
import { SharedReviewService } from "../../shared-expenses/shared-review.service";
import { sharedReviewMock } from "../../shared-expenses/__fixtures__/shared-review";
import { McpReportsTools } from "./reports.tool";
import { requestContextStorage } from "../../common/request-context";
import { mcpTestCtx, McpTestContext } from "../testing/mcp-test-context";

describe("McpReportsTools", () => {
  let tool: McpReportsTools;
  let sharedReview: ReturnType<typeof sharedReviewMock>;
  let reportsService: Record<string, jest.Mock>;
  let netWorthService: Record<string, jest.Mock>;
  let categoriesService: Record<string, jest.Mock>;
  let server: { registerTool: jest.Mock };
  let ctx: McpTestContext;
  const handlers: Record<string, (...args: any[]) => any> = {};

  beforeEach(() => {
    reportsService = {
      getSpendingByCategory: jest.fn(),
      getSpendingByPayee: jest.fn(),
      getIncomeVsExpenses: jest.fn(),
      getMonthlySpendingTrend: jest.fn(),
      getIncomeBySource: jest.fn(),
      getMonthlyComparison: jest.fn(),
      getSpendingAnomalies: jest.fn(),
      getLlmTaxSummary: jest.fn(),
    };
    netWorthService = {
      getLlmHistory: jest.fn(),
    };

    categoriesService = { resolveCategoryGroupNames: jest.fn() };

    sharedReview = sharedReviewMock();
    tool = new McpReportsTools(
      sharedReview as unknown as SharedReviewService,
      reportsService as any,
      netWorthService as any,
      categoriesService as any,
    );

    server = {
      registerTool: jest.fn((name, _opts, handler) => {
        handlers[name] = handler;
      }),
    };

    ctx = mcpTestCtx();
    tool.register(server as any);
  });

  it.each([
    "spending_by_category",
    "spending_by_payee",
    "income_vs_expenses",
    "monthly_trend",
    "income_by_source",
    "spending_anomalies",
    "month_comparison",
    "net_worth_history",
    "tax_summary",
  ])(
    "discloses shared review for %s, including array results",
    async (type) => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      for (const method of Object.values(reportsService))
        method.mockResolvedValue([{ amount: 100 }]);
      netWorthService.getLlmHistory.mockResolvedValue([{ amount: 100 }]);
      sharedReview.annotate.mockImplementation(async (_user, data) => ({
        items: data,
        sharedExpenses: { pendingCount: 2 },
      }));
      const result = await handlers.generate_report({ type }, ctx);
      expect(sharedReview.annotate).toHaveBeenCalledWith("u1", [
        { amount: 100 },
      ]);
      expect(result.structuredContent).toEqual({
        items: [{ amount: 100 }],
        sharedExpenses: { pendingCount: 2 },
      });
    },
  );

  it("should register 1 tool", () => {
    expect(server.registerTool).toHaveBeenCalledTimes(1);
  });

  describe("generate_report", () => {
    it("should require read scope", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      const result = await handlers["generate_report"](
        {
          type: "spending_by_category",
          startDate: "2025-01-01",
          endDate: "2025-01-31",
        },
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("read");
    });

    it("defaults the range to the user's day (#2365)", async () => {
      // 12:00 UTC on 2026-11-27 is already 2026-11-28 in Kiritimati.
      jest.useFakeTimers({ now: new Date("2026-11-27T12:00:00Z") });
      try {
        ctx.setUser({ userId: "u1", scopes: "read" });
        reportsService.getSpendingByCategory.mockResolvedValue({ data: [] });
        await requestContextStorage.run(
          { userId: "u1", timezone: "Pacific/Kiritimati" },
          () =>
            handlers["generate_report"]({ type: "spending_by_category" }, ctx),
        );
        expect(reportsService.getSpendingByCategory).toHaveBeenCalledWith(
          "u1",
          "2026-10-29",
          "2026-11-28",
          undefined,
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it("should run spending_by_category report", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      reportsService.getSpendingByCategory.mockResolvedValue({ data: [] });

      const result = await handlers["generate_report"](
        {
          type: "spending_by_category",
          startDate: "2025-01-01",
          endDate: "2025-01-31",
        },
        ctx,
      );
      expect(reportsService.getSpendingByCategory).toHaveBeenCalledWith(
        "u1",
        "2025-01-01",
        "2025-01-31",
        undefined,
      );
      expect(result.isError).toBeUndefined();
    });

    it("should pass a withheld total and its gap through unchanged (INV-FX-001)", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      const report = {
        data: [],
        totalSpending: null,
        knownSpending: 50,
        currency: "USD",
        missingCurrencies: ["JPY"],
        excludedCount: 1,
      };
      reportsService.getSpendingByCategory.mockResolvedValue(report);

      const result = await handlers["generate_report"](
        {
          type: "spending_by_category",
          startDate: "2025-01-01",
          endDate: "2025-01-31",
        },
        ctx,
      );

      expect(result.structuredContent).toEqual(report);
    });

    it("should run spending_by_payee report", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      reportsService.getSpendingByPayee.mockResolvedValue({ data: [] });

      await handlers["generate_report"](
        {
          type: "spending_by_payee",
          startDate: "2025-01-01",
          endDate: "2025-01-31",
        },
        ctx,
      );
      expect(reportsService.getSpendingByPayee).toHaveBeenCalled();
    });

    it("should run income_vs_expenses report", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      reportsService.getIncomeVsExpenses.mockResolvedValue({ data: [] });

      await handlers["generate_report"](
        {
          type: "income_vs_expenses",
          startDate: "2025-01-01",
          endDate: "2025-01-31",
        },
        ctx,
      );
      expect(reportsService.getIncomeVsExpenses).toHaveBeenCalled();
    });

    it("should run monthly_trend report", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      reportsService.getMonthlySpendingTrend.mockResolvedValue({ data: [] });

      await handlers["generate_report"](
        {
          type: "monthly_trend",
          startDate: "2025-01-01",
          endDate: "2025-01-31",
        },
        ctx,
      );
      expect(reportsService.getMonthlySpendingTrend).toHaveBeenCalled();
    });

    it("should run income_by_source report", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      reportsService.getIncomeBySource.mockResolvedValue({ data: [] });

      await handlers["generate_report"](
        {
          type: "income_by_source",
          startDate: "2025-01-01",
          endDate: "2025-01-31",
        },
        ctx,
      );
      expect(reportsService.getIncomeBySource).toHaveBeenCalled();
    });

    it("applies default dates when omitted", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      reportsService.getSpendingByCategory.mockResolvedValue({ data: [] });

      await handlers["generate_report"]({ type: "spending_by_category" }, ctx);

      expect(reportsService.getSpendingByCategory).toHaveBeenCalledWith(
        "u1",
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        undefined,
      );
    });

    it("resolves categoryGroups by name and groups by category group", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      categoriesService.resolveCategoryGroupNames.mockResolvedValue(["g1"]);
      reportsService.getIncomeVsExpenses.mockResolvedValue({ data: [] });
      await handlers["generate_report"](
        {
          type: "income_vs_expenses",
          startDate: "2025-01-01",
          endDate: "2025-01-31",
          categoryGroups: ["Essentials"],
          groupBy: "categoryGroup",
        },
        ctx,
      );
      expect(categoriesService.resolveCategoryGroupNames).toHaveBeenCalledWith(
        "u1",
        ["Essentials"],
      );
      expect(reportsService.getIncomeVsExpenses).toHaveBeenCalledWith(
        "u1",
        "2025-01-01",
        "2025-01-31",
        { categoryGroupIds: ["g1"], groupBy: "categoryGroup" },
      );
    });

    it("withholds a partial group's total, keeping its converted part as knownTotal", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      const complete = {
        categoryGroupId: "g1",
        categoryGroupName: "Home",
        total: 40,
        missingCurrencies: [],
        excludedCount: 0,
        categoryIds: ["c1"],
      };
      const partial = {
        categoryGroupId: "g2",
        categoryGroupName: "Travel",
        total: 60,
        missingCurrencies: ["JPY"],
        excludedCount: 1,
        categoryIds: ["c2"],
      };
      reportsService.getSpendingByCategory.mockResolvedValue({
        data: [],
        totalSpending: null,
        knownSpending: 100,
        currency: "USD",
        missingCurrencies: ["JPY"],
        excludedCount: 1,
        categoryGroups: [partial, complete],
      });

      const result = await handlers["generate_report"](
        { type: "spending_by_category", groupBy: "categoryGroup" },
        ctx,
      );

      expect(result.structuredContent.categoryGroups).toEqual([
        { ...partial, total: null, knownTotal: 60 },
        complete,
      ]);
    });

    it("refuses an unknown group name without running the report", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      categoriesService.resolveCategoryGroupNames.mockRejectedValue(
        new BadRequestException('No category group named "Nope".'),
      );
      const result = await handlers["generate_report"](
        { type: "spending_by_category", categoryGroups: ["Nope"] },
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Nope");
      expect(reportsService.getSpendingByCategory).not.toHaveBeenCalled();
    });

    it("refuses categoryGroups on a report that cannot take them", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      const result = await handlers["generate_report"](
        { type: "spending_by_payee", categoryGroups: ["Essentials"] },
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(reportsService.getSpendingByPayee).not.toHaveBeenCalled();
    });

    it("returns error when no user context", async () => {
      ctx.setUser(undefined);

      const result = await handlers["generate_report"](
        { type: "spending_by_category" },
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("No user context");
    });

    describe("type: month_comparison", () => {
      it("requires read scope", async () => {
        ctx.setUser({ userId: "u1", scopes: "write" });

        const result = await handlers["generate_report"](
          { type: "month_comparison", month: "2026-01" },
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("read");
      });

      it("calls getMonthlyComparison and returns data", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        const mockData = { currentMonth: "2026-01", previousMonth: "2025-12" };
        reportsService.getMonthlyComparison.mockResolvedValue(mockData);

        const result = await handlers["generate_report"](
          { type: "month_comparison", month: "2026-01" },
          ctx,
        );

        expect(result.isError).toBeUndefined();
        expect(reportsService.getMonthlyComparison).toHaveBeenCalledWith(
          "u1",
          "2026-01",
        );
        const parsed = result.structuredContent as any;
        expect(parsed.currentMonth).toBe("2026-01");
      });

      it("returns error on service exception", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        reportsService.getMonthlyComparison.mockRejectedValue(
          new Error("Service failure"),
        );

        const result = await handlers["generate_report"](
          { type: "month_comparison", month: "2026-01" },
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("An error occurred");
      });

      it("defaults month to the previous calendar month when omitted", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        reportsService.getMonthlyComparison.mockResolvedValue({});

        await handlers["generate_report"]({ type: "month_comparison" }, ctx);

        expect(reportsService.getMonthlyComparison).toHaveBeenCalledWith(
          "u1",
          expect.stringMatching(/^\d{4}-\d{2}$/),
        );
      });
    });

    describe("type: spending_anomalies", () => {
      it("detects anomalies over the default window at the default threshold", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        reportsService.getSpendingAnomalies.mockResolvedValue([]);

        const result = await handlers["generate_report"](
          { type: "spending_anomalies" },
          ctx,
        );
        // The report's own six-month window at the Reports page's threshold;
        // the months were once passed as the threshold (A26-M34).
        expect(reportsService.getSpendingAnomalies).toHaveBeenCalledWith(
          "u1",
          2,
          6,
        );
        expect(result.isError).toBeUndefined();
      });

      it("uses custom months", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        reportsService.getSpendingAnomalies.mockResolvedValue([]);

        await handlers["generate_report"](
          { type: "spending_anomalies", months: 12 },
          ctx,
        );
        expect(reportsService.getSpendingAnomalies).toHaveBeenCalledWith(
          "u1",
          2,
          12,
        );
      });
    });

    describe("type: net_worth_history", () => {
      it("requires read scope", async () => {
        ctx.setUser({ userId: "u1", scopes: "write" });

        const result = await handlers["generate_report"](
          { type: "net_worth_history" },
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("read");
      });

      it("calls getLlmHistory and returns the monthly history", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        netWorthService.getLlmHistory.mockResolvedValue([
          { month: "2025-01", assets: 1, liabilities: 0, netWorth: 1 },
          { month: "2025-02", assets: 2, liabilities: 0, netWorth: 2 },
        ]);

        const result = await handlers["generate_report"](
          { type: "net_worth_history" },
          ctx,
        );

        expect(result.isError).toBeUndefined();
        expect(netWorthService.getLlmHistory).toHaveBeenCalledWith(
          "u1",
          undefined,
          undefined,
        );
        // A bare array is wrapped under `items`: structured content must be an
        // object, and this report type is the one that returns a plain list.
        const parsed = (result.structuredContent as any).items;
        expect(parsed).toHaveLength(2);
      });

      it("passes through explicit start and end dates", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        netWorthService.getLlmHistory.mockResolvedValue([]);

        await handlers["generate_report"](
          {
            type: "net_worth_history",
            startDate: "2024-01-01",
            endDate: "2024-12-31",
          },
          ctx,
        );
        expect(netWorthService.getLlmHistory).toHaveBeenCalledWith(
          "u1",
          "2024-01-01",
          "2024-12-31",
        );
      });

      it("returns error on service exception", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        netWorthService.getLlmHistory.mockRejectedValue(new Error("boom"));

        const result = await handlers["generate_report"](
          { type: "net_worth_history" },
          ctx,
        );
        expect(result.isError).toBe(true);
      });
    });

    describe("type: tax_summary", () => {
      const withheld = {
        taxYear: {
          year: 2025,
          label: "2025-2026",
          startDate: "2025-04-06",
          endDate: "2026-04-05",
        },
        currency: "CAD",
        fxComplete: false,
        missingCurrencies: ["EUR"],
        totals: { deductible: null, taxPaid: 120 },
        knownSubtotals: { deductible: 400, taxPaid: 120 },
        sections: [
          { treatment: "DEDUCTIBLE", total: null, knownTotal: 400, forms: [] },
        ],
        untrackedCategoryCount: 2,
        categoryCount: 3,
        truncated: false,
      };

      it("passes the year and the user's day through, and the withheld total unchanged (INV-FX-001)", async () => {
        // 12:00 UTC on 2026-11-27 is already 2026-11-28 in Kiritimati.
        jest.useFakeTimers({ now: new Date("2026-11-27T12:00:00Z") });
        try {
          ctx.setUser({ userId: "u1", scopes: "read" });
          reportsService.getLlmTaxSummary.mockResolvedValue(withheld);
          const result = await requestContextStorage.run(
            { userId: "u1", timezone: "Pacific/Kiritimati" },
            () =>
              handlers["generate_report"](
                { type: "tax_summary", year: 2025 },
                ctx,
              ),
          );
          expect(reportsService.getLlmTaxSummary).toHaveBeenCalledWith(
            "u1",
            2025,
            "2026-11-28",
          );
          expect(result.structuredContent).toEqual(withheld);
        } finally {
          jest.useRealTimers();
        }
      });

      it("leaves the year to the domain service when omitted", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        reportsService.getLlmTaxSummary.mockResolvedValue(withheld);
        await handlers["generate_report"]({ type: "tax_summary" }, ctx);
        expect(reportsService.getLlmTaxSummary).toHaveBeenCalledWith(
          "u1",
          undefined,
          expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        );
      });

      it("refuses category groups rather than ignoring them", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        const result = await handlers["generate_report"](
          { type: "tax_summary", categoryGroups: ["Essentials"] },
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(reportsService.getLlmTaxSummary).not.toHaveBeenCalled();
      });

      it("requires read scope", async () => {
        ctx.setUser({ userId: "u1", scopes: "write" });
        const result = await handlers["generate_report"](
          { type: "tax_summary" },
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(reportsService.getLlmTaxSummary).not.toHaveBeenCalled();
      });
    });
  });
});
