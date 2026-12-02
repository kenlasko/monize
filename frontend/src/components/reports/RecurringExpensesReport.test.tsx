import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@/test/render";
import { RecurringExpensesReport } from "./RecurringExpensesReport";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrencyCompact: (n: number) => `$${n.toFixed(2)}`,
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
      defaultCurrency: "CAD",
    }),
};
});

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    formatDate: (date: string) => `preferred-date:${date}`,
    formatDateWithoutYear: (date: string) => `preferred-short-date:${date}`,
  }),
}));

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: any) => (
    <div data-testid="responsive-container">{children}</div>
  ),
  PieChart: ({ children }: any) => (
    <div data-testid="pie-chart">{children}</div>
  ),
  // Expose the onClick handler so a test can simulate a slice click, and render
  // the first data point so the Cell children path executes.
  Pie: ({ onClick, data }: any) => (
    <button
      data-testid="pie-slice"
      onClick={() => onClick?.(data?.[0])}
    >
      slice
    </button>
  ),
  Cell: () => null,
  // Render the custom tooltip content in both active and inactive states so the
  // CustomTooltip branches are exercised.
  Tooltip: ({ content }: any) => {
    if (content && content.type) {
      const C = content.type;
      const props = content.props || {};
      return (
        <div>
          <C
            {...props}
            active={true}
            payload={[{ payload: { payeeName: "Tooltip Payee", occurrences: 9, frequency: "WEEKLY", totalAmount: 12.34, averageAmount: 1.23, color: "#3b82f6" } }]}
          />
          <C {...props} active={false} payload={[]} />
        </div>
      );
    }
    return null;
  },
}));

const mockGetRecurringExpenses = vi.fn();

vi.mock("@/lib/built-in-reports", () => ({
  builtInReportsApi: {
    getRecurringExpenses: (...args: any[]) => mockGetRecurringExpenses(...args),
  },
}));

const mockExportToCsv = vi.fn();
vi.mock("@/lib/csv-export", () => ({
  exportToCsv: (...args: any[]) => mockExportToCsv(...args),
}));

const mockExportToPdf = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/pdf-export", () => ({
  exportToPdf: (...args: any[]) => mockExportToPdf(...args),
}));

vi.mock("@/components/ui/ExportDropdown", () => ({
  ExportDropdown: ({ onExportCsv, onExportPdf }: any) => (
    <div data-testid="export-dropdown">
      <button data-testid="export-csv" onClick={onExportCsv}>CSV</button>
      <button data-testid="export-pdf" onClick={onExportPdf}>PDF</button>
    </div>
  ),
}));

vi.mock("@/lib/logger", () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("RecurringExpensesReport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPush.mockClear();
  });

  it("shows loading state initially", () => {
    mockGetRecurringExpenses.mockReturnValue(new Promise(() => {}));
    render(<RecurringExpensesReport />);
    expect(document.querySelector(".animate-pulse")).toBeTruthy();
  });

  it("renders empty state when no recurring expenses", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [],
      summary: { uniquePayees: 0, totalRecurring: 0, monthlyEstimate: 0 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => {
      expect(
        screen.getByText(/No recurring expenses found/),
      ).toBeInTheDocument();
    });
  });

  it("renders summary and table with data", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 15.99,
          totalAmount: 95.94,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: {
        uniquePayees: 1,
        totalRecurring: 95.94,
        monthlyEstimate: 15.99,
      },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => {
      expect(screen.getByText("Netflix")).toBeInTheDocument();
    });
    expect(screen.getByText("Recurring Expenses")).toBeInTheDocument();
    expect(screen.getByText("6-Month Total")).toBeInTheDocument();
    expect(screen.getByText("Monthly Estimate")).toBeInTheDocument();
  });

  it("surfaces a retryable error state when the API fails", async () => {
    mockGetRecurringExpenses.mockRejectedValue(new Error("API error"));
    render(<RecurringExpensesReport />);
    await waitFor(() => {
      expect(
        screen.getByText(/failed to load report data/i),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: /try again/i }),
    ).toBeInTheDocument();
  });

  it("renders chart section with data", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 15.99,
          totalAmount: 95.94,
          lastTransactionDate: "2025-01-15",
        },
        {
          payeeId: "p-2",
          payeeName: "Gym",
          categoryName: "Health",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 50.0,
          totalAmount: 300.0,
          lastTransactionDate: "2025-01-10",
        },
      ],
      summary: {
        uniquePayees: 2,
        totalRecurring: 395.94,
        monthlyEstimate: 65.99,
      },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => {
      expect(screen.getByText("Top 10 Recurring Expenses")).toBeInTheDocument();
    });
    expect(screen.getByText("All Recurring Expenses")).toBeInTheDocument();
    expect(screen.getByText("Netflix")).toBeInTheDocument();
    expect(screen.getByText("Gym")).toBeInTheDocument();
  });

  it("renders table with frequency badges for different types", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Weekly Sub",
          categoryName: "Subscriptions",
          frequency: "WEEKLY",
          occurrences: 24,
          averageAmount: 5.0,
          totalAmount: 120.0,
          lastTransactionDate: "2025-01-15",
        },
        {
          payeeId: "p-2",
          payeeName: "Bi-weekly Pay",
          categoryName: "Services",
          frequency: "BIWEEKLY",
          occurrences: 12,
          averageAmount: 30.0,
          totalAmount: 360.0,
          lastTransactionDate: "2025-01-12",
        },
        {
          payeeId: null,
          payeeName: "Quarterly Bill",
          categoryName: null,
          frequency: "OCCASIONAL",
          occurrences: 3,
          averageAmount: 100.0,
          totalAmount: 300.0,
          lastTransactionDate: "2025-01-01",
        },
      ],
      summary: { uniquePayees: 3, totalRecurring: 780, monthlyEstimate: 130 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => {
      expect(screen.getByText("Weekly")).toBeInTheDocument();
    });
    expect(screen.getByText("Every 2 Weeks")).toBeInTheDocument();
    expect(screen.getByText("Occasional")).toBeInTheDocument();
    expect(screen.getByText("Uncategorized")).toBeInTheDocument();
    expect(screen.getByText("Weekly")).toHaveClass("bg-purple-100");
    expect(screen.getByText("Occasional")).toHaveClass("bg-gray-100");
  });

  // During a rolling deploy an older backend answers with a frequency code this
  // build has no entry for. `FREQUENCY_BADGE_CLASS[code]` was `undefined` --
  // which an interpolated className carries to the DOM as the literal class
  // name `undefined` -- and the catalogue lookup missed, rendering the raw
  // `reports.recurringExpenses.frequency.<code>` key path on screen.
  it("falls back for a frequency code this build does not know", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Legacy Sub",
          categoryName: "Subscriptions",
          // What an older backend sent before the codes were uppercased.
          frequency: "Monthly" as unknown as "MONTHLY",
          occurrences: 6,
          averageAmount: 10,
          totalAmount: 60,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: { uniquePayees: 1, totalRecurring: 60, monthlyEstimate: 10 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByText("Legacy Sub")).toBeInTheDocument());
    // The code itself, never the key path.
    const badge = screen.getByText("Monthly");
    expect(badge.textContent).not.toContain("recurringExpenses.frequency");
    // IRREGULAR's neutral classes, never the literal `undefined`.
    expect(badge).toHaveClass("bg-gray-100");
    expect(badge.className).not.toContain("undefined");
  });

  // The Frequency column is ORDINAL: sorting it on the localized LABEL gives
  // "Every 2 Weeks, Irregular, Monthly, Occasional, Weekly" ascending --
  // alphabetical, and a different order in every language. Ascending must be
  // most frequent first, which is `RECURRING_EXPENSE_FREQUENCIES`' own order.
  it("sorts the frequency column by frequency, not by its label's alphabet", async () => {
    const row = (payeeName: string, frequency: string) => ({
      payeeId: null,
      payeeName,
      categoryName: null,
      frequency: frequency as unknown as "MONTHLY",
      occurrences: 6,
      averageAmount: 10,
      totalAmount: 60,
      lastTransactionDate: "2025-01-15",
    });
    mockGetRecurringExpenses.mockResolvedValue({
      // Deliberately in an order neither the frequency order nor the alphabet.
      data: [
        row("Occasional Co", "OCCASIONAL"),
        row("Weekly Co", "WEEKLY"),
        row("Irregular Co", "IRREGULAR"),
        row("Monthly Co", "MONTHLY"),
        row("Biweekly Co", "BIWEEKLY"),
      ],
      summary: { uniquePayees: 5, totalRecurring: 300, monthlyEstimate: 50 },
    });
    const { container } = render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByText("Weekly Co")).toBeInTheDocument());

    // The Frequency header is the third column of the column header row.
    const columnHeader = container.querySelectorAll("table thead tr")[1];
    const frequencyHeader = columnHeader.querySelectorAll("th")[2];
    fireEvent.click(frequencyHeader);

    const payees = Array.from(container.querySelectorAll("tbody tr")).map(
      (tr) => tr.querySelector("td")?.textContent,
    );
    expect(payees).toEqual([
      "Weekly Co",
      "Biweekly Co",
      "Monthly Co",
      "Occasional Co",
      "Irregular Co",
    ]);

    // Descending is the same order reversed, not another alphabet.
    fireEvent.click(frequencyHeader);
    const reversed = Array.from(container.querySelectorAll("tbody tr")).map(
      (tr) => tr.querySelector("td")?.textContent,
    );
    expect(reversed).toEqual([
      "Irregular Co",
      "Occasional Co",
      "Monthly Co",
      "Biweekly Co",
      "Weekly Co",
    ]);
  });

  it("renders minimum occurrences selector", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [],
      summary: { uniquePayees: 0, totalRecurring: 0, monthlyEstimate: 0 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => {
      expect(screen.getByText("Minimum Occurrences")).toBeInTheDocument();
    });
    expect(screen.getByText("(in last 6 months)")).toBeInTheDocument();
  });

  it("navigates to transactions page on table row click", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 15.99,
          totalAmount: 95.94,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: {
        uniquePayees: 1,
        totalRecurring: 95.94,
        monthlyEstimate: 15.99,
      },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => {
      expect(screen.getByText("Netflix")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("Netflix"));
    expect(mockPush).toHaveBeenCalledWith("/transactions?payeeId=p-1");
  });

  it("does not navigate when payeeId is null", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: null,
          payeeName: "Unknown Store",
          categoryName: "Shopping",
          frequency: "MONTHLY",
          occurrences: 4,
          averageAmount: 50,
          totalAmount: 200,
          lastTransactionDate: "2025-01-10",
        },
      ],
      summary: { uniquePayees: 1, totalRecurring: 200, monthlyEstimate: 50 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByText("Unknown Store")).toBeInTheDocument());
    fireEvent.click(screen.getByText("Unknown Store"));
    expect(mockPush).not.toHaveBeenCalled();
    // ...and a row whose click does nothing is not a tab stop either: a focus
    // stop that does nothing on Enter is one the reader has to escape.
    expect(screen.getByText("Unknown Store").closest("tr")).not.toHaveAttribute(
      "tabindex",
    );
  });

  // The row is the click target where it names a payee, so it has to be
  // reachable and operable from the keyboard there as well (WCAG 2.1.1).
  // Before the fix this row was a `cursor-pointer` `<tr>` with an `onClick` and
  // no `tabIndex` and no `onKeyDown` -- the whole suite was green over a row no
  // keyboard user could use, so this case is what fails on that shape.
  it("activates a payee row from the keyboard", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 15.99,
          totalAmount: 95.94,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: { uniquePayees: 1, totalRecurring: 95.94, monthlyEstimate: 15.99 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByText("Netflix")).toBeInTheDocument());
    const row = screen.getByText("Netflix").closest("tr") as HTMLElement;
    expect(row).toHaveAttribute("tabindex", "0");

    fireEvent.keyDown(row, { key: "Enter" });
    expect(mockPush).toHaveBeenCalledWith("/transactions?payeeId=p-1");

    mockPush.mockClear();
    fireEvent.keyDown(row, { key: " " });
    expect(mockPush).toHaveBeenCalledWith("/transactions?payeeId=p-1");

    // A key the row does not claim stays the browser's.
    mockPush.mockClear();
    fireEvent.keyDown(row, { key: "a" });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("exports CSV when export button clicked", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: null,
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 15.99,
          totalAmount: 95.94,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: { uniquePayees: 1, totalRecurring: 95.94, monthlyEstimate: 15.99 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByTestId("export-csv")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("export-csv"));
    expect(mockExportToCsv).toHaveBeenCalledWith(
      "recurring-expenses",
      expect.any(Array),
      expect.any(Array),
    );
    expect(mockExportToCsv.mock.calls[0][2][0].slice(0, 3)).toEqual([
      "Netflix",
      "Uncategorized",
      "Monthly",
    ]);
    // A CSV is machine-read, so the Last Paid column is ISO and NOT the
    // reader's preferred format: two readers exporting the same rows must get
    // one file, and a localized date is ambiguous and sorts lexicographically
    // wrong. `preferred-date:...` here would be asserting that defect; the PDF
    // keeps the reader's format, which the mobileWrapped suite pins.
    expect(mockExportToCsv.mock.calls[0][2][0][6]).toBe("2025-01-15");
  });

  it("writes the reader's own date format and the table's amounts to the PDF, where the CSV writes ISO and numbers", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: null,
          frequency: "MONTHLY",
          occurrences: 6,
          // 2.50498 read once at two places, as the server sends it.
          averageAmount: 2.5,
          totalAmount: 95.94,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: { uniquePayees: 1, totalRecurring: 95.94, monthlyEstimate: 15.99 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByTestId("export-pdf")).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId("export-pdf"));
    });
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalledTimes(1));
    // Same record, same columns, same order as the CSV -- a PDF is a READING
    // surface, so the cells whose rendering depends on its reader differ: the
    // date and the two amounts, formatted as the table shows them.
    expect(mockExportToPdf.mock.calls[0][0].tableData.rows[0]).toEqual([
      "Netflix",
      "Uncategorized",
      "Monthly",
      6,
      "$2.50",
      "$95.94",
      "preferred-date:2025-01-15",
    ]);
    fireEvent.click(screen.getByTestId("export-csv"));
    expect(mockExportToCsv.mock.calls[0][2][0].slice(4, 6)).toEqual([2.5, 95.94]);
  });

  it("changes min occurrences when selector changes", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [],
      summary: { uniquePayees: 0, totalRecurring: 0, monthlyEstimate: 0 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByText("Minimum Occurrences")).toBeInTheDocument());
    const select = screen.getByRole("combobox");
    fireEvent.change(select, { target: { value: "5" } });
    await waitFor(() => expect(mockGetRecurringExpenses).toHaveBeenCalledWith(5));
  });

  it("exports a PDF with summary cards, chart legend and table rows", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 15.99,
          totalAmount: 95.94,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: { uniquePayees: 1, totalRecurring: 95.94, monthlyEstimate: 15.99 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByTestId("export-pdf")).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId("export-pdf"));
    });
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalledTimes(1));
    const arg = mockExportToPdf.mock.calls[0][0];
    expect(arg.title).toBe("Recurring Expenses");
    expect(arg.filename).toBe("recurring-expenses");
    expect(arg.summaryCards).toHaveLength(3);
    expect(arg.chartLegend[0].label).toContain("Netflix");
    expect(arg.tableData.rows[0][0]).toBe("Netflix");
    expect(arg.tableData.rows[0][6]).toBe("preferred-date:2025-01-15");
  });

  it("renders the custom tooltip and navigates on pie slice click", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 15.99,
          totalAmount: 95.94,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: { uniquePayees: 1, totalRecurring: 95.94, monthlyEstimate: 15.99 },
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getByTestId("pie-slice")).toBeInTheDocument());
    // Custom tooltip content is rendered by the recharts mock in active state.
    expect(screen.getByText(/9 transactions - Weekly/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("pie-slice"));
    expect(mockPush).toHaveBeenCalledWith("/transactions?payeeId=p-1");
  });

  it("exercises every sortable column on the recurring expenses table", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p1",
          payeeName: "Netflix",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 15,
          totalAmount: 90,
          lastTransactionDate: "2024-06-15",
        },
        {
          payeeId: "p2",
          payeeName: "Spotify",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 10,
          totalAmount: 60,
          lastTransactionDate: "2024-06-10",
        },
      ],
      summary: { uniquePayees: 2, totalRecurring: 150, monthlyEstimate: 25 },
    });
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(<RecurringExpensesReport />));
    });
    await waitFor(() => expect(container.querySelector("table")).toBeInTheDocument());
    const headerCount = container.querySelectorAll("table thead th").length;
    expect(headerCount).toBeGreaterThan(0);
    for (let __i = 0; __i < headerCount; __i += 1) {
      const __ths = container.querySelectorAll("table thead th");
      if (!__ths[__i]) break;
      await act(async () => { fireEvent.click(__ths[__i]); });
    }
    for (let __i = 0; __i < headerCount; __i += 1) {
      const __ths = container.querySelectorAll("table thead th");
      if (!__ths[__i]) break;
      await act(async () => { fireEvent.click(__ths[__i]); });
    }
  });

  it("marks the null summary totals as subtotals and shows no 0.00", async () => {
    mockGetRecurringExpenses.mockResolvedValue({
      data: [
        {
          payeeId: "p-1",
          payeeName: "Netflix",
          categoryName: "Entertainment",
          frequency: "MONTHLY",
          occurrences: 6,
          averageAmount: 50,
          totalAmount: 50,
          lastTransactionDate: "2025-01-15",
        },
      ],
      summary: {
        uniquePayees: 1,
        totalRecurring: null,
        knownTotalRecurring: 50,
        monthlyEstimate: null,
        knownMonthlyEstimate: 50,
        monthCount: 6,
      },
      currency: "CAD",
      missingCurrencies: ["JPY"],
      excludedCount: 1,
    });
    render(<RecurringExpensesReport />);
    await waitFor(() => expect(screen.getAllByTestId("partial-total")).toHaveLength(2));
    screen.getAllByTestId("partial-total").forEach((marker) => expect(marker).toHaveTextContent("$50.00"));
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
    expect(screen.getByTestId("partial-data-notice")).toHaveTextContent("JPY");
    fireEvent.click(screen.getByTestId("export-csv"));
    const rows = mockExportToCsv.mock.calls.at(-1)![2] as unknown[][];
    expect(rows.at(-1)![0]).toEqual(expect.stringContaining("JPY"));
  });
});
