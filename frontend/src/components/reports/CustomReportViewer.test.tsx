import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@/test/render";
import { CustomReportViewer } from "./CustomReportViewer";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
      formatCurrencyCompact: (n: number) => `$${n.toFixed(0)}`,
      defaultCurrency: "CAD",
    }),
};
});
vi.mock("@/hooks/useDateFormat", () => ({
  useDateFormat: () => ({
    formatDate: (d: string) => d,
  }),
}));

vi.mock("@/components/ui/Button", () => ({
  Button: ({ children, ...props }: any) => (
    <button {...props}>{children}</button>
  ),
}));

vi.mock("@/components/reports/ReportChart", () => ({
  ReportChart: ({
    data,
    onDataPointClick,
    partialTotal,
    totalLabel,
    totalRowCount,
    signed,
  }: {
    data?: Array<{ id?: string; label?: string }>;
    onDataPointClick?: (id: string) => void;
    partialTotal?: { excludedCount: number } | null;
    totalLabel?: string;
    totalRowCount?: number;
    signed?: boolean;
  }) => (
    <div
      data-testid="report-chart"
      data-partial={partialTotal ? String(partialTotal.excludedCount) : ""}
      data-total-label={totalLabel ?? ""}
      data-total-count={totalRowCount}
      data-signed={signed ? "true" : "false"}
    >
      {(data ?? []).map((item) => (
        <button
          key={item.id}
          type="button"
          data-testid={`chart-point-${item.id}`}
          data-label={item.label}
          onClick={() => item.id && onDataPointClick?.(item.id)}
        />
      ))}
    </div>
  ),
}));

vi.mock("@/components/ui/IconPicker", () => ({
  getIconComponent: () => <span data-testid="icon" />,
}));

const mockGetById = vi.fn();
const mockExecute = vi.fn();

vi.mock("@/lib/custom-reports", () => ({
  customReportsApi: {
    getById: (...args: any[]) => mockGetById(...args),
    execute: (...args: any[]) => mockExecute(...args),
    // The header's report switcher lists the user's saved reports beside the
    // built-in ones; these tests are about the viewer, so both lookups answer
    // empty rather than reaching for the network.
    getAll: vi.fn().mockResolvedValue([]),
  },
}));

const mockGetCategoryGroups = vi.fn();
vi.mock("@/lib/category-groups", () => ({
  categoryGroupsApi: { getAll: (...args: any[]) => mockGetCategoryGroups(...args) },
}));

vi.mock("@/lib/investment-reports", () => ({
  investmentReportsApi: { getAll: vi.fn().mockResolvedValue([]) },
}));

vi.mock("@/lib/logger", () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("CustomReportViewer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPush.mockClear();
    mockGetCategoryGroups.mockResolvedValue([
      { id: "g-1", name: "Automobile" },
      { id: "g-2", name: "Home" },
    ]);
  });

  it("shows loading state initially", async () => {
    mockGetById.mockReturnValue(new Promise(() => {}));
    await act(async () => { render(<CustomReportViewer reportId="rpt-1" />); });
    expect(document.querySelector(".animate-spin")).toBeTruthy();
  });

  it("renders not found when report fails to load", async () => {
    mockGetById.mockRejectedValue(new Error("Not found"));
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Report not found")).toBeInTheDocument();
    });
    expect(screen.getByText("Back to Reports")).toBeInTheDocument();
  });

  it("renders report header and results", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Monthly Spending",
      description: "Track monthly spending",
      icon: "chart-bar",
      backgroundColor: "#3b82f6",
      viewType: "BAR_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "CATEGORY",
      isFavourite: false,
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "BAR_CHART",
      groupBy: "CATEGORY",
      data: [{ label: "Groceries", value: 500, count: 20, id: "cat-1" }],
      summary: { total: 500, count: 20 },
      timeframe: {
        label: "Last 3 months",
        startDate: "2024-10-01",
        endDate: "2025-01-01",
      },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Monthly Spending")).toBeInTheDocument();
    });
    expect(screen.getByText("Track monthly spending")).toBeInTheDocument();
    expect(screen.getByText("Edit")).toBeInTheDocument();
  });

  it("renders the period selector with the saved timeframe selected", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Test Report",
      viewType: "TABLE",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "NONE",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "TABLE",
      groupBy: "NONE",
      data: [],
      summary: { total: 0, count: 0 },
      timeframe: { label: "Last 3 months" },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Use saved timeframe" })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "YTD" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Custom" })).toBeInTheDocument();
    expect(mockExecute).toHaveBeenCalledWith("rpt-1", {});
    // The saved timeframe has no neighbouring period to step to.
    expect(screen.queryByTestId("report-period-navigator")).toBeNull();
  });

  it("renders no data message when result has empty data", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Empty Report",
      viewType: "PIE_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "CATEGORY",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "PIE_CHART",
      groupBy: "CATEGORY",
      data: [],
      summary: { total: 0, count: 0 },
      timeframe: {
        label: "Last 3 months",
        startDate: "2024-10-01",
        endDate: "2025-01-01",
      },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(
        screen.getByText("No data found for the selected criteria"),
      ).toBeInTheDocument();
    });
  });

  it("renders pie chart legend when data is present with pie view", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Pie Report",
      icon: "chart-pie",
      backgroundColor: "#ef4444",
      viewType: "PIE_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "CATEGORY",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "PIE_CHART",
      groupBy: "CATEGORY",
      data: [
        { label: "Food", value: 500, count: 20, id: "cat-1", color: "#ff0000" },
        {
          label: "Transport",
          value: 200,
          count: 10,
          id: "cat-2",
          color: "#00ff00",
        },
      ],
      summary: { total: 700, count: 30 },
      timeframe: {
        label: "Last 3 months",
        startDate: "2024-10-01",
        endDate: "2025-01-01",
      },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Pie Report")).toBeInTheDocument();
    });
    // Wait for the report execution to complete and legend to render
    await waitFor(() => {
      expect(screen.getByText("Food")).toBeInTheDocument();
    });
    expect(screen.getByText("Transport")).toBeInTheDocument();
    // Summary values
    expect(screen.getByText("$700.00")).toBeInTheDocument();
    expect(screen.getByText("30 transactions")).toBeInTheDocument();
  });

  it("keeps a listed row with no rate out of the legend, which only names what the chart draws (issue #2342)", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Bar List",
      viewType: "BAR_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "NONE",
      config: {
        metric: "NONE",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "BAR_CHART",
      groupBy: "NONE",
      data: [
        { label: "Hotel", value: null, count: 1, id: "tx-1", accountAmount: 100, accountCurrency: "USD" },
        { label: "Groceries", value: 50, count: 1, id: "tx-2", accountAmount: 50, accountCurrency: "CAD" },
      ],
      summary: { total: null, knownTotal: 50, count: 2, average: null },
      currency: "CAD",
      missingCurrencies: ["USD"],
      excludedCount: 1,
      timeframe: {
        label: "Last 3 months",
        startDate: "2024-10-01",
        endDate: "2025-01-01",
      },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Groceries")).toBeInTheDocument();
    });

    expect(screen.queryByText("Hotel")).not.toBeInTheDocument();
    // The chart still receives the row: its table and exports list it.
    expect(screen.getByTestId("chart-point-tx-1")).toBeInTheDocument();
    expect(screen.getByTestId("report-chart")).toHaveAttribute("data-partial", "1");
  });

  it("renders bar chart legend", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Bar Report",
      viewType: "BAR_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "PAYEE",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "BAR_CHART",
      groupBy: "PAYEE",
      data: [
        { label: "Amazon", value: 300, count: 5, id: "22222222-2222-4222-8222-222222222222", color: "#3b82f6" },
      ],
      summary: { total: 300, count: 5 },
      timeframe: {
        label: "Last 3 months",
        startDate: "2024-10-01",
        endDate: "2025-01-01",
      },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Bar Report")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText("Amazon")).toBeInTheDocument();
    });
  });

  it("renders report without description and icon", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Simple Report",
      viewType: "TABLE",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "NONE",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "TABLE",
      groupBy: "NONE",
      data: [{ label: "Item 1", value: 100, count: 2, id: "i-1" }],
      summary: { total: 100, count: 2 },
      timeframe: { label: "Last 3 months" },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Simple Report")).toBeInTheDocument();
    });
  });

  it("navigates to transactions with category on legend click", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Nav Report",
      viewType: "PIE_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "CATEGORY",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "PIE_CHART",
      groupBy: "CATEGORY",
      data: [
        {
          label: "Groceries",
          value: 500,
          count: 20,
          id: "11111111-1111-4111-8111-111111111111",
          color: "#ff0000",
        },
      ],
      summary: { total: 500, count: 20 },
      timeframe: {
        label: "Last 3 months",
        startDate: "2024-10-01",
        endDate: "2025-01-01",
      },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Groceries")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("Groceries"));
    expect(mockPush).toHaveBeenCalledWith(
      "/transactions?categoryIds=11111111-1111-4111-8111-111111111111&startDate=2024-10-01&endDate=2025-01-01",
    );
  });

  it("navigates to transactions with payee on legend click", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Payee Report",
      viewType: "BAR_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "PAYEE",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "BAR_CHART",
      groupBy: "PAYEE",
      data: [
        { label: "Amazon", value: 300, count: 5, id: "22222222-2222-4222-8222-222222222222", color: "#3b82f6" },
      ],
      summary: { total: 300, count: 5 },
      timeframe: {
        label: "Last 3 months",
        startDate: "2024-10-01",
        endDate: "2025-01-01",
      },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Amazon")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("Amazon"));
    expect(mockPush).toHaveBeenCalledWith(
      "/transactions?payeeIds=22222222-2222-4222-8222-222222222222&startDate=2024-10-01&endDate=2025-01-01",
    );
  });

  it("opens a listed transaction under the report's own filters and flashes it", async () => {
    const account = "33333333-3333-4333-8333-333333333333";
    const category = "44444444-4444-4444-8444-444444444444";
    const tx = "55555555-5555-4555-8555-555555555555";
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Christmas",
      viewType: "TABLE",
      timeframeType: "YEAR_TO_DATE",
      groupBy: "NONE",
      config: {
        metric: "NONE",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {
        filterGroups: [
          { conditions: [{ field: "account", value: [account] }] },
          { conditions: [{ field: "category", value: [category] }] },
        ],
      },
    });
    mockExecute.mockResolvedValue({
      viewType: "TABLE",
      groupBy: "NONE",
      data: [
        { label: "Toy Store", value: 80, count: 1, id: tx, date: "2025-12-10", payee: "Toy Store" },
      ],
      summary: { total: 80, knownTotal: 80, count: 1, average: 80 },
      timeframe: { label: "Year to date", startDate: "2025-01-01", endDate: "2025-12-31" },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByTestId(`chart-point-${tx}`)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`chart-point-${tx}`));
    expect(mockPush).toHaveBeenCalledWith(
      `/transactions?categoryIds=${category}&accountIds=${account}&accountStatus=all` +
        `&startDate=2025-01-01&endDate=2025-12-31&targetTransactionId=${tx}`,
    );
  });

  it("assigns distinct legend swatch colours when data has no colour", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Uncoloured Report",
      viewType: "PIE_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "CATEGORY",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockResolvedValue({
      viewType: "PIE_CHART",
      groupBy: "CATEGORY",
      data: [
        { label: "Food", value: 500, count: 20, id: "cat-1" },
        { label: "Transport", value: 200, count: 10, id: "cat-2" },
        { label: "Utilities", value: 150, count: 5, id: "cat-3" },
      ],
      summary: { total: 850, count: 35 },
      timeframe: {
        label: "Last 3 months",
        startDate: "2024-10-01",
        endDate: "2025-01-01",
      },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Food")).toBeInTheDocument();
    });
    const swatches = document.querySelectorAll<HTMLElement>(
      "button .w-3.h-3.rounded-full",
    );
    expect(swatches.length).toBe(3);
    const colours = Array.from(swatches).map((el) => el.style.backgroundColor);
    // Each swatch must have a colour, and they must not all be identical.
    colours.forEach((c) => expect(c).toBeTruthy());
    expect(new Set(colours).size).toBe(3);
  });

  it("handles execute error gracefully", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "Error Report",
      viewType: "TABLE",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "NONE",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    });
    mockExecute.mockRejectedValue(new Error("Execute failed"));
    render(<CustomReportViewer reportId="rpt-1" />);
    await waitFor(() => {
      expect(screen.getByText("Error Report")).toBeInTheDocument();
    });
  });
  describe("partial conversion", () => {
    const savedReport = {
      id: "rpt-1",
      name: "Partial Report",
      viewType: "BAR_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "CATEGORY",
      config: {
        metric: "TOTAL_AMOUNT",
        direction: "EXPENSES_ONLY",
        includeTransfers: false,
      },
      filters: {},
    };
    const executed = {
      viewType: "BAR_CHART",
      groupBy: "CATEGORY",
      data: [{ label: "Groceries", value: 200, count: 1, id: "cat-1" }],
      timeframe: { label: "Last 3 months" },
      currency: "CAD",
    };

    it("marks a withheld total as partial and shows the known part, never zero", async () => {
      mockGetById.mockResolvedValue(savedReport);
      mockExecute.mockResolvedValue({
        ...executed,
        summary: { total: null, knownTotal: 200, count: 1, average: null },
        missingCurrencies: ["JPY"],
        excludedCount: 1,
      });
      render(<CustomReportViewer reportId="rpt-1" />);

      const marker = await screen.findByTestId("partial-total");
      expect(marker).toHaveTextContent("$200.00");
      expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
      expect(screen.getByTestId("partial-data-notice")).toHaveTextContent(
        "JPY",
      );
    });

    it("names both the budget-income pair and an independent reporting-rate gap", async () => {
      mockGetById.mockResolvedValue({ ...savedReport, config: { ...savedReport.config, metric: "BUDGET_VARIANCE" } });
      mockExecute.mockResolvedValue({
        ...executed,
        currency: "USD",
        summary: { total: null, knownTotal: 0, count: 2, average: null },
        missingCurrencies: ["EUR"],
        budgetIncomeMissingRatePairs: ["JPY->CAD"],
        excludedCount: 2,
      });
      render(<CustomReportViewer reportId="rpt-1" />);
      const notice = await screen.findByTestId("partial-data-notice");
      expect(notice).toHaveTextContent("JPY->CAD");
      expect(notice).toHaveTextContent("EUR->USD");
      expect(notice).not.toHaveTextContent("JPY->USD");
    });

    it("shows no marker or notice when nothing was excluded", async () => {
      mockGetById.mockResolvedValue(savedReport);
      mockExecute.mockResolvedValue({
        ...executed,
        summary: { total: 200, knownTotal: 200, count: 1, average: 200 },
        missingCurrencies: [],
        excludedCount: 0,
      });
      render(<CustomReportViewer reportId="rpt-1" />);

      await screen.findByText("$200.00");
      expect(screen.queryByTestId("partial-total")).not.toBeInTheDocument();
      expect(screen.queryByTestId("partial-data-notice")).not.toBeInTheDocument();
    });

    it("formats the count metric's headline as a number, not money", async () => {
      mockGetById.mockResolvedValue({
        ...savedReport,
        config: { ...savedReport.config, metric: "COUNT" },
      });
      mockExecute.mockResolvedValue({
        ...executed,
        summary: { total: 42, knownTotal: 42, count: 42, average: 1 },
        missingCurrencies: [],
        excludedCount: 0,
      });
      render(<CustomReportViewer reportId="rpt-1" />);

      await screen.findByText("42");
      expect(screen.queryByText("$42.00")).not.toBeInTheDocument();
    });

    it("marks a total withheld by truncation as truncated, not as an excluded transaction", async () => {
      mockGetById.mockResolvedValue(savedReport);
      mockExecute.mockResolvedValue({
        ...executed,
        summary: { total: null, knownTotal: 200, count: 1, average: null },
        missingCurrencies: [],
        excludedCount: 0,
        truncated: true,
      });
      render(<CustomReportViewer reportId="rpt-1" />);

      expect(await screen.findByTestId("truncated-notice")).toBeInTheDocument();
      // The shared marker, explained by the row limit, not by a missing rate.
      expect(screen.getByTestId("partial-total")).toHaveTextContent("$200.00");
      // The chart's Total row (table and PDF) is still marked partial.
      expect(screen.getByTestId("report-chart")).toHaveAttribute("data-partial", "1");
    });
  });

  describe("estimated (provisional) amounts", () => {
    const savedReport = {
      id: "rpt-1",
      name: "Transfers Report",
      viewType: "BAR_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "CATEGORY",
      config: { metric: "TOTAL_AMOUNT", direction: "BOTH", includeTransfers: true },
      filters: {},
    };
    const executed = {
      viewType: "BAR_CHART",
      groupBy: "CATEGORY",
      data: [{ label: "Transfers", value: 80, count: 1, id: "cat-1" }],
      timeframe: { label: "Last 3 months" },
      currency: "EUR",
      missingCurrencies: [],
    };

    it("marks the headline and adds the note when the figures include one", async () => {
      mockGetById.mockResolvedValue(savedReport);
      mockExecute.mockResolvedValue({
        ...executed,
        summary: { total: 80, knownTotal: 80, count: 1, average: 80, provisionalCount: 1 },
        excludedCount: 0,
        provisionalCount: 1,
      });
      render(<CustomReportViewer reportId="rpt-1" />);

      expect(await screen.findByTestId("provisional-mark")).toBeInTheDocument();
      expect(screen.getByTestId("provisional-data-notice")).toHaveTextContent(
        "1 amount in these figures is an estimate",
      );
      // The figure is shown, not withheld: an estimate is not a gap.
      expect(screen.queryByTestId("partial-total")).not.toBeInTheDocument();
    });

    it("marks nothing at a count of 0 or without a count", async () => {
      mockGetById.mockResolvedValue(savedReport);
      mockExecute.mockResolvedValue({
        ...executed,
        summary: { total: 80, knownTotal: 80, count: 1, average: 80 },
        excludedCount: 0,
      });
      const { unmount } = render(<CustomReportViewer reportId="rpt-1" />);
      await screen.findByTestId("report-chart");
      expect(screen.queryByTestId("provisional-mark")).not.toBeInTheDocument();
      expect(screen.queryByTestId("provisional-data-notice")).not.toBeInTheDocument();
      unmount();

      mockExecute.mockResolvedValue({
        ...executed,
        summary: { total: 80, knownTotal: 80, count: 1, average: 80, provisionalCount: 0 },
        excludedCount: 0,
        provisionalCount: 0,
      });
      render(<CustomReportViewer reportId="rpt-1" />);
      await screen.findByTestId("report-chart");
      expect(screen.queryByTestId("provisional-mark")).not.toBeInTheDocument();
      expect(screen.queryByTestId("provisional-data-notice")).not.toBeInTheDocument();
    });

    it("shows both marks when the total is partial and provisional", async () => {
      mockGetById.mockResolvedValue(savedReport);
      mockExecute.mockResolvedValue({
        ...executed,
        summary: { total: null, knownTotal: 80, count: 2, average: null, provisionalCount: 1 },
        missingCurrencies: ["JPY"],
        excludedCount: 1,
        provisionalCount: 1,
      });
      render(<CustomReportViewer reportId="rpt-1" />);

      const headline = await screen.findByTestId("partial-total");
      expect(headline).toContainElement(screen.getByTestId("partial-total-marker"));
      expect(headline).toContainElement(screen.getByTestId("provisional-mark"));
      expect(screen.getByTestId("partial-data-notice")).toBeInTheDocument();
      expect(screen.getByTestId("provisional-data-notice")).toBeInTheDocument();
    });
  });

  // Discussion #1978: a both-direction figure says what it measures.
  describe("measure caption", () => {
    const report = (config: Record<string, unknown>) => ({
      id: "rpt-1",
      name: "Both Ways",
      viewType: "TABLE",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "NONE",
      config: { metric: "NONE", direction: "BOTH", includeTransfers: false, ...config },
      filters: {},
    });
    const executed = {
      viewType: "TABLE",
      groupBy: "NONE",
      data: [
        { label: "Salary", value: 1000, count: 1, id: "tx-1" },
        { label: "Rent", value: -300, count: 1, id: "tx-2" },
      ],
      summary: { total: 700, knownTotal: 700, count: 2, average: 350 },
      timeframe: { label: "Last 3 months" },
      currency: "CAD",
    };

    it("names a both-direction list's headline a net amount and signs its rows", async () => {
      mockGetById.mockResolvedValue(report({}));
      mockExecute.mockResolvedValue(executed);
      render(<CustomReportViewer reportId="rpt-1" />);

      expect(await screen.findByTestId("report-measure")).toHaveTextContent("Net amount");
      expect(screen.getByText("$700.00")).toBeInTheDocument();
      const chart = screen.getByTestId("report-chart");
      expect(chart).toHaveAttribute("data-total-label", "Net amount");
      expect(chart).toHaveAttribute("data-signed", "true");
    });

    it("names it net cash movement when transfers are included", async () => {
      mockGetById.mockResolvedValue(report({ includeTransfers: true }));
      mockExecute.mockResolvedValue(executed);
      render(<CustomReportViewer reportId="rpt-1" />);

      expect(await screen.findByTestId("report-measure")).toHaveTextContent("Net cash movement");
    });

    it.each([
      { signedTotal: true, expense: -70, total: 930, caption: "Net amount" },
      { signedTotal: undefined, expense: 70, total: 1070, caption: "Total of unsigned category amounts" },
    ])("uses the server's measure for the same saved Both / Total report: $caption", async ({ signedTotal, expense, total, caption }) => {
      const groupBy = "CATEGORY";
      mockGetById.mockResolvedValue({ ...report({ metric: "TOTAL_AMOUNT" }), groupBy });
      mockExecute.mockResolvedValue({
        ...executed, groupBy, signedTotal,
        data: [{ id: "salary", label: "Salary", value: 1000, count: 1 }, { id: "food", label: "Food", value: expense, count: 1 }],
        summary: { total, knownTotal: total, count: 2 },
      });
      await act(async () => { render(<CustomReportViewer reportId="rpt-1" />); });

      expect(screen.getByTestId("report-measure")).toHaveTextContent(caption);
      expect(screen.getByText(`$${total.toFixed(2)}`)).toBeInTheDocument();
      const chart = screen.getByTestId("report-chart");
      expect(chart).toHaveAttribute("data-total-label", caption);
      expect(chart).toHaveAttribute("data-signed", signedTotal ? "true" : "false");
      if (signedTotal) expect(chart).toHaveAttribute("data-total-count", "2");
      else expect(chart).not.toHaveAttribute("data-total-count");
    });

    it.each([
      { name: "mixed signs", values: [-70, 100, ...Array<number>(14).fill(0)], metric: "TOTAL_AMOUNT", groupBy: "CATEGORY" },
      { name: "an ungrouped signed transaction list", values: [-300, 300, ...Array<number>(20).fill(0)], metric: "NONE", groupBy: "NONE" },
      { name: "all zero", values: [0, 0], metric: "TOTAL_AMOUNT", groupBy: "CATEGORY" },
    ])("exposes every signed pie amount in the keyboard-accessible legend for $name", async ({ values, metric, groupBy }) => {
      const viewType = "PIE_CHART";
      const data = values.map((value, index) => ({
        label: `Group ${index + 1}`, id: `cat-${index}`, value, count: 2,
      }));
      const total = values.reduce((sum, value) => sum + value, 0);
      mockGetById.mockResolvedValue({ ...report({ metric }), viewType, groupBy });
      mockExecute.mockResolvedValue({
        ...executed, viewType, groupBy, data, signedTotal: true, summary: { total, knownTotal: total, count: data.length * 2 },
      });

      await act(async () => { render(<CustomReportViewer reportId="rpt-1" />); });

      for (const row of data) {
        const entry = screen.getByRole("button", { name: `${row.label} $${row.value.toFixed(2)}` });
        expect(entry).toBeEnabled();
      }
    });

    it.each([
      { metric: "NONE", value: -20, label: "Net cash movement" },
      { metric: "AVERAGE", value: -6.67, label: "Average Amount" },
    ])("shows the signed March CAD $metric figure and passes its label to the chart and exports", async ({ metric, value, label }) => {
      const groupBy = "CATEGORY";
      mockGetById.mockResolvedValue({ ...report({ metric, includeTransfers: true }), groupBy });
      mockExecute.mockResolvedValue({
        ...executed, groupBy, signedTotal: true,
        data: [{ id: "investments", label: "Investments", value, count: 3 }],
        summary: { total: value, knownTotal: value, count: 3 },
      });
      render(<CustomReportViewer reportId="rpt-1" />);
      expect(await screen.findByTestId("report-measure")).toHaveTextContent(label);
      const chart = screen.getByTestId("report-chart");
      expect(chart).toHaveAttribute("data-signed", "true");
      expect(chart).toHaveAttribute("data-total-label", label);
      expect(screen.getByText(`$${value.toFixed(2)}`)).toBeInTheDocument();
    });

    it("passes the transaction count for the overall average across overlapping tags", async () => {
      mockGetById.mockResolvedValue({ ...report({ metric: "AVERAGE" }), groupBy: "TAG" });
      mockExecute.mockResolvedValue({
        ...executed, groupBy: "TAG", signedTotal: true,
        data: [
          { label: "Travel", value: -100, count: 1 },
          { label: "Summer", value: -100, count: 1 },
          { label: "Untagged", value: 30, count: 1 },
        ],
        summary: { total: -35, knownTotal: -35, count: 2, average: -35 },
      });
      await act(async () => { render(<CustomReportViewer reportId="rpt-1" />); });
      expect(screen.getByTestId("report-chart")).toHaveAttribute("data-total-count", "2");
    });

    it("labels grouped No Aggregation from an older server as unsigned", async () => {
      mockGetById.mockResolvedValue({ ...report({}), groupBy: "CATEGORY" });
      mockExecute.mockResolvedValue({ ...executed, groupBy: "CATEGORY" });
      render(<CustomReportViewer reportId="rpt-1" />);

      expect(await screen.findByTestId("report-measure")).toHaveTextContent(
        "Total of unsigned category amounts",
      );
      expect(screen.getByTestId("report-chart")).toHaveAttribute("data-signed", "false");
    });

    it("adds no caption to a one-direction report", async () => {
      mockGetById.mockResolvedValue(report({ direction: "EXPENSES_ONLY" }));
      mockExecute.mockResolvedValue(executed);
      render(<CustomReportViewer reportId="rpt-1" />);

      await screen.findByText("$700.00");
      expect(screen.queryByTestId("report-measure")).not.toBeInTheDocument();
      expect(screen.getByTestId("report-chart")).toHaveAttribute("data-total-label", "");
    });
  });

  it("labels a category-group report's rows, translating the No group row", async () => {
    mockGetById.mockResolvedValue({
      id: "rpt-1",
      name: "By group",
      description: null,
      icon: "chart-bar",
      backgroundColor: "#3b82f6",
      viewType: "BAR_CHART",
      timeframeType: "LAST_3_MONTHS",
      groupBy: "CATEGORY_GROUP",
      isFavourite: false,
      config: { metric: "TOTAL_AMOUNT", direction: "EXPENSES_ONLY", includeTransfers: false },
      filters: { categoryGroupIds: ["g-1", "none"] },
    });
    mockExecute.mockResolvedValue({
      viewType: "BAR_CHART",
      groupBy: "CATEGORY_GROUP",
      data: [
        { label: "Essentials", value: 500, count: 20, id: "g-1" },
        { label: "No group", value: 80, count: 3, id: "none" },
      ],
      summary: { total: 580, count: 23 },
      timeframe: { label: "Last 3 months", startDate: "2024-10-01", endDate: "2025-01-01" },
    });
    render(<CustomReportViewer reportId="rpt-1" />);
    expect(await screen.findByTestId("chart-point-g-1")).toHaveAttribute("data-label", "Essentials");
    expect(screen.getByTestId("chart-point-none")).toHaveAttribute("data-label", "No group");
  });

  describe("drilling a report on category groups", () => {
    const setup = (groupBy: string, categoryGroupIds: string[] | undefined, data: any[]) => {
      mockGetById.mockResolvedValue({
        id: "rpt-1",
        name: "Cars",
        description: null,
        icon: "chart-bar",
        backgroundColor: "#3b82f6",
        viewType: "BAR_CHART",
        timeframeType: "LAST_3_MONTHS",
        groupBy,
        isFavourite: false,
        config: { metric: "TOTAL_AMOUNT", direction: "EXPENSES_ONLY", includeTransfers: false },
        filters: categoryGroupIds ? { categoryGroupIds } : {},
      });
      mockExecute.mockResolvedValue({
        viewType: "BAR_CHART",
        groupBy,
        data,
        summary: { total: 100, count: 3 },
        timeframe: { label: "Last 3 months", startDate: "2024-10-01", endDate: "2025-01-01" },
      });
      render(<CustomReportViewer reportId="rpt-1" />);
    };
    const search = () => new URLSearchParams(mockPush.mock.calls.at(-1)![0].split("?")[1]).get("search");

    it("opens the register on the clicked group, and No group as -group:*", async () => {
      setup("CATEGORY_GROUP", undefined, [
        { label: "Automobile", value: 60, count: 2, id: "g-1" },
        { label: "No group", value: 40, count: 1, id: "none" },
      ]);
      fireEvent.click(await screen.findByTestId("chart-point-g-1"));
      expect(search()).toBe('group:="Automobile"');
      fireEvent.click(screen.getByTestId("chart-point-none"));
      expect(search()).toBe("-group:*");
    });

    it("carries a single saved group filter into another grouping's drill", async () => {
      setup("PAYEE", ["g-1"], [{ label: "Shell", value: 60, count: 2, id: "11111111-1111-4111-8111-111111111111" }]);
      const point = await screen.findByTestId("chart-point-11111111-1111-4111-8111-111111111111");
      await waitFor(() => expect(mockGetCategoryGroups).toHaveBeenCalled());
      await waitFor(() => {
        mockPush.mockClear();
        fireEvent.click(point);
        expect(mockPush).toHaveBeenCalled();
      });
      expect(search()).toBe('group:="Automobile"');
    });

    it("carries several saved groups as one value list", async () => {
      setup("PAYEE", ["g-1", "g-2"], [{ label: "Shell", value: 60, count: 2, id: "11111111-1111-4111-8111-111111111111" }]);
      const point = await screen.findByTestId("chart-point-11111111-1111-4111-8111-111111111111");
      await waitFor(() => {
        mockPush.mockClear();
        fireEvent.click(point);
        expect(mockPush).toHaveBeenCalled();
      });
      expect(search()).toBe('group:="Automobile"|"Home"');
      expect(screen.queryByTestId("drill-group-note")).not.toBeInTheDocument();
    });

    it("does not drill when No group is saved beside a group, and says why", async () => {
      setup("PAYEE", ["g-1", "none"], [{ label: "Shell", value: 60, count: 2, id: "11111111-1111-4111-8111-111111111111" }]);
      const point = await screen.findByTestId("chart-point-11111111-1111-4111-8111-111111111111");
      expect(await screen.findByTestId("drill-group-note")).toBeInTheDocument();
      fireEvent.click(point);
      expect(mockPush).not.toHaveBeenCalled();
    });
  });
});
