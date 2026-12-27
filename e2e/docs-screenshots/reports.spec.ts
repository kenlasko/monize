import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { apiFor, scrollUnderHeader, waitForReady } from "../readme/session";
import { cardOf, docShot, openDocsSession } from "./capture";

// website/docs/reports.md (and the report pictures budgets.md and
// currency-management.md show). The builders are filled in for the picture
// and left without saving.

test.describe.configure({ timeout: 300_000 });

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  context = await openDocsSession(browser);
  page = await context.newPage();
  await page.goto("/dashboard");
});

test.afterAll(async () => {
  await context.close();
});

const top = () => page.evaluate(() => window.scrollTo(0, 0));
const chartDrawn = () =>
  expect(page.locator(".recharts-surface").first()).toBeVisible({
    timeout: 60_000,
  });

/** Open `path` and wait for it; the development build compiles a route on its first visit. */
async function go(path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("main").first()).toBeVisible({ timeout: 90_000 });
  // A busy development server can keep a spinner turning past waitForReady's own wait.
  await expect(page.locator(".animate-spin, .animate-pulse")).toHaveCount(0, {
    timeout: 90_000,
  });
  await waitForReady(page);
}

/** A built-in report, once its first chart (or `ready`) is on screen. */
async function openReport(slug: string, ready?: Locator): Promise<void> {
  await go(`/reports/${slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (ready) await expect(ready).toBeVisible({ timeout: 60_000 });
  else await chartDrawn();
  await expect(page.locator(".animate-spin, .animate-pulse")).toHaveCount(0, {
    timeout: 90_000,
  });
  await waitForReady(page);
}

/** The id of the saved custom report called `name` in the demo data. */
async function customReportId(name: string): Promise<string> {
  const reports =
    await apiFor(page).get<{ id: string; name: string }[]>("/reports/custom");
  const found = reports.find((r) => r.name === name);
  if (!found)
    throw new Error(`The demo data has no custom report named "${name}".`);
  return found.id;
}

test("reports-page", async () => {
  await go("/reports");
  await expect(page.getByRole("group", { name: "Category" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Spending by Category", exact: true }),
  ).toBeVisible();
  await docShot(page, "reports-page");
});

test("report-spending-category", async () => {
  await openReport("spending-by-category");
  await top();
  await docShot(page, "report-spending-category");
});

/** The open account selector of Spending by Category: its report behind it, unscrolled. */
async function openAccountSelector(): Promise<void> {
  await openReport("spending-by-category");
  await top();
  await page.getByRole("button", { name: "Filter by account" }).click();
  await expect(
    page.getByRole("button", { name: "Select All" }),
  ).toBeVisible();
}

test("account-picker-filter", async () => {
  await openAccountSelector();
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("button", { name: "Type", exact: true }).click();
  await page.getByRole("button", { name: "Credit Card", exact: true }).click();
  await expect(
    page.getByText("Every match, and new ones as you open them"),
  ).toBeVisible();
  await chartDrawn();
  await docShot(page, "account-picker-filter");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.keyboard.press("Escape");
});

test("account-picker-saved", async () => {
  // Two that were saved before; a second run finds them there.
  const api = apiFor(page);
  const surface = "accounts";
  const existing = await api.get<{ name: string }[]>(
    `/saved-filters?surface=${surface}`,
  );
  for (const [name, filters] of [
    ["All my cards", { accountTypes: ["CREDIT_CARD"], accountStatus: "active" }],
    ["Savings accounts", { accountTypes: ["SAVINGS"] }],
  ] as const) {
    if (!existing.some((row) => row.name === name))
      await api.post("/saved-filters", { surface, name, filters });
  }
  await openAccountSelector();
  await page.getByRole("button", { name: /^All my cards/ }).click();
  await expect(page.getByText("Saved as All my cards")).toBeVisible();
  await chartDrawn();
  await docShot(page, "account-picker-saved");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.keyboard.press("Escape");
});

test("report-income-expenses", async () => {
  await openReport("income-vs-expenses");
  await expect(page.getByText("Total Income")).toBeVisible();
  await top();
  await docShot(page, "report-income-expenses");
});

test("report-tax-summary", async () => {
  // The tax year that holds today, from the demo's tax-included categories:
  // taxable income, credits, the home-office deduction and tax paid.
  await openReport(
    "tax-summary",
    page.getByRole("heading", { name: /^Tax year / }),
  );
  await expect(page.getByText("Tax credits claimable")).toBeVisible();
  await top();
  await docShot(page, "report-tax-summary");
});

test("report-tag-breakdown", async () => {
  await openReport("income-vs-expenses");
  await page.getByRole("combobox").first().selectOption({ label: "project" });
  await chartDrawn();
  await waitForReady(page);
  const breakdown = page.getByRole("heading", {
    name: /Break down by tag key/,
  });
  await expect(breakdown).toBeVisible();
  await scrollUnderHeader(page, breakdown, 40);
  await docShot(page, "report-tag-breakdown");
});

test("report-net-worth", async () => {
  await openReport("net-worth");
  await top();
  await docShot(page, "report-net-worth");
});

test("report-monthly-breakdown", async () => {
  await openReport(
    "monthly-category-breakdown",
    page.getByRole("table").first(),
  );
  await top();
  await docShot(page, "report-monthly-breakdown");
});

test("report-monthly-breakdown-transfers", async () => {
  // A Transfer category and one transfer under it, seeded for this picture and
  // removed afterwards so no other picture shows them.
  const api = apiFor(page);
  const accounts =
    await api.get<{ id: string; accountType: string; currencyCode: string }[]>(
      "/accounts",
    );
  const from = accounts.find((a) => a.accountType === "CHEQUING");
  const to = accounts.find(
    (a) => a.accountType === "SAVINGS" && a.currencyCode === from?.currencyCode,
  );
  if (!from || !to)
    throw new Error("The demo data has no chequing and savings pair.");
  const category = await api.post<{ id: string }>("/categories", {
    name: "Savings contributions",
    type: "transfer",
  });
  const lastMonth = new Date();
  lastMonth.setDate(1);
  lastMonth.setMonth(lastMonth.getMonth() - 1);
  const transfer = await api.post<{
    fromTransaction: { id: string };
    toTransaction: { id: string };
  }>("/transactions/transfer", {
    fromAccountId: from.id,
    toAccountId: to.id,
    amount: 500,
    transactionDate: lastMonth.toISOString().slice(0, 10),
    categoryId: category.id,
  });
  try {
    await openReport(
      "monthly-category-breakdown",
      page.getByRole("table").first(),
    );
    const row = page
      .getByRole("row")
      .filter({ hasText: "Savings contributions" })
      .first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    await scrollUnderHeader(page, row, 200);
    await docShot(page, "report-monthly-breakdown-transfers");
  } finally {
    // Each leg is a row of its own.
    await api.delete(`/transactions/${transfer.fromTransaction.id}`);
    await api
      .delete(`/transactions/${transfer.toTransaction.id}`)
      .catch(() => undefined);
    await api.delete(`/categories/${category.id}`);
  }
});

test("report-cash-flow-sankey", async () => {
  await openReport(
    "cash-flow-sankey",
    page.getByRole("img", { name: /^Cash flow diagram/ }),
  );
  await top();
  await docShot(page, "report-cash-flow-sankey");
});

test("report-portfolio-value", async () => {
  await openReport("portfolio-value");
  await top();
  await docShot(page, "report-portfolio-value");
});

test("report-security-performance", async () => {
  await go("/reports/security-performance");
  // Three of the demo holdings, compared on one chart.
  await page.getByRole("button", { name: "Select securities..." }).click();
  for (const name of [
    "VFV - Vanguard S&P 500 Index ETF",
    "XAW - iShares Core MSCI All Country World ex Canada",
    "XIU - iShares S&P/TSX 60 Index ETF",
  ]) {
    await page.getByRole("checkbox", { name }).check();
  }
  // Close the list by clicking away from it.
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByPlaceholder("Search...")).toHaveCount(0);
  await chartDrawn();
  await expect(page.locator(".animate-spin, .animate-pulse")).toHaveCount(0, {
    timeout: 90_000,
  });
  await waitForReady(page);
  await top();
  await docShot(page, "report-security-performance");
});

test("report-asset-allocation", async () => {
  // The demo funds carry no saved split; two are given one so the picture shows
  // a class made of whole stocks and portions of funds.
  const api = apiFor(page);
  const splits: Record<string, { name: string; weight: number }[]> = {
    VFV: [{ name: "Stocks", weight: 1 }],
    XAW: [
      { name: "Stocks", weight: 0.95 },
      { name: "Cash", weight: 0.05 },
    ],
    VCN: [{ name: "Stocks", weight: 1 }],
    ZAG: [{ name: "Bonds", weight: 1 }],
  };
  const securities =
    await api.get<{ id: string; symbol: string }[]>("/securities");
  for (const { id, symbol } of securities) {
    if (splits[symbol])
      await api.patch(`/securities/${id}`, { assetWeightings: splits[symbol] });
  }
  await openReport(
    "asset-allocation?view=assetClass&slice=canonical:equity&accounts=all",
    page.getByRole("table", { name: "Equities" }),
  );
  await top();
  await docShot(page, "report-asset-allocation");
});

test("report-currency-exposure", async () => {
  await openReport("currency-exposure");
  await top();
  await docShot(page, "report-currency-exposure");
});

test("report-foreign-currency-fees", async () => {
  await openReport(
    "foreign-currency-fees",
    page.getByText("Hotel Avenida Palace").first(),
  );
  await top();
  await docShot(page, "report-foreign-currency-fees");
});

test("report-monte-carlo", async () => {
  await go("/reports/monte-carlo-simulation");
  await page.getByText("Retire at 60, balanced portfolio").first().click();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(
    page.getByRole("heading", { name: "Performance Summary" }),
  ).toBeVisible({
    timeout: 60_000,
  });
  await chartDrawn();
  await waitForReady(page);
  await scrollUnderHeader(
    page,
    page.getByRole("button", { name: "Run again" }),
    40,
  );
  await docShot(page, "report-monte-carlo");
});

test("report-budget-vs-actual", async () => {
  await openReport("budget-vs-actual");
  await top();
  await docShot(page, "report-budget-vs-actual");
});

test("report-budget-annual", async () => {
  await openReport("budget-vs-actual");
  await page.getByRole("button", { name: "By Category", exact: true }).click();
  const heading = page.getByRole("heading", {
    name: "Annual Budget vs Actual",
  });
  const card = cardOf(heading);
  await expect(card.getByRole("table")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".animate-spin, .animate-pulse")).toHaveCount(0, {
    timeout: 90_000,
  });
  // The table is taller than the screen: the picture is the viewport from
  // its heading down, not a crop the sticky app header would cover.
  await scrollUnderHeader(page, heading);
  await waitForReady(page);
  await docShot(page, "report-budget-annual");
});

test("report-rolling-forecast", async () => {
  const table = page.getByRole("table", { name: /Rolling Annual Forecast/ });
  await openReport("rolling-annual-forecast", table);
  await page
    .getByRole("switch", { name: "Compare with the annual budget" })
    .click();
  await expect(
    table.getByRole("columnheader", { name: "Difference" }),
  ).toBeVisible();
  // Folded and scrolled to its heading, the picture holds the whole statement.
  await page.getByRole("button", { name: "Collapse All" }).click();
  await scrollUnderHeader(page, page.getByText(/^Finished months show/));
  await waitForReady(page);
  await docShot(page, "report-rolling-forecast");
});

test("report-budget-health-score", async () => {
  await openReport(
    "budget-health-score",
    page.getByText(/Excellent|Good|Needs Attention|Off Track/).first(),
  );
  await top();
  await docShot(page, "report-budget-health-score");
});

test("report-switcher", async () => {
  await openReport("spending-by-category");
  await top();
  await page.getByRole("button", { name: "Switch to another report" }).click();
  await expect(page.getByPlaceholder("Filter reports...")).toBeVisible();
  await docShot(page, "report-switcher");
  await page.keyboard.press("Escape");
});

test("custom-report-builder", async () => {
  await go("/reports/custom/new");
  await expect(
    page.getByRole("heading", { name: "Create Custom Report" }),
  ).toBeVisible();
  await page.getByLabel("Report Name").fill("Monthly Food Spending");
  await page.getByLabel("Group By").selectOption({ label: "Month" });
  await page.getByLabel("Timeframe").selectOption({ label: "Last 12 Months" });
  await top();
  await docShot(page, "custom-report-builder");
});

test("report-filter-builder", async () => {
  await go("/reports/custom/new");
  const filters = cardOf(
    page.getByRole("heading", { name: "Filters (optional)" }),
  );
  await filters.getByRole("button", { name: "Add filter group" }).click();
  await expect(
    filters.getByRole("button", { name: "Add OR condition" }),
  ).toBeVisible();
  await scrollUnderHeader(page, filters);
  await docShot(page, "report-filter-builder", filters);
});

test("report-chart-table", async () => {
  const id = await customReportId("Dining & Entertainment");
  await go(`/reports/custom/${id}`);
  await expect(page.getByRole("table").first()).toBeVisible({
    timeout: 60_000,
  });
  await waitForReady(page);
  await top();
  await docShot(page, "report-chart-table");
});

test("report-custom-chart", async () => {
  const id = await customReportId("Monthly Spending by Category");
  await go(`/reports/custom/${id}`);
  await chartDrawn();
  await waitForReady(page);
  await top();
  await docShot(page, "report-custom-chart");
});

test("report-investment-builder", async () => {
  await go("/reports/investment/new");
  await expect(
    page.getByRole("heading", { name: "Create Investment Report" }),
  ).toBeVisible();
  await page.getByLabel("Report Name").fill("Holdings by currency");
  await top();
  await docShot(page, "report-investment-builder");
});

test("report-pivot-income-expenses", async () => {
  const api = apiFor(page);
  const report = await api.post<{ id: string }>("/reports/custom", {
    name: "Income & Expenses",
    viewType: "PIVOT_TABLE",
    timeframeType: "LAST_6_MONTHS",
    groupBy: "NONE",
    filters: {},
    config: {
      metric: "TOTAL_AMOUNT",
      direction: "BOTH",
      categoryType: "ALL",
      includeTransfers: false,
      pivot: {
        rows: { field: "INCOME_EXPENSE" },
        columns: { field: "MONTH" },
        percentOf: "NONE",
      },
    },
  });
  // Deleted again, so the other pictures' report lists stay the demo data's.
  try {
    await go(`/reports/custom/${report.id}`);
    const table = page.getByTestId("pivot-table");
    await expect(table.getByText("Net income")).toBeVisible({
      timeout: 60_000,
    });
    // One category stays open, to show the subcategories; the rest fold.
    const open = table.getByRole("button", { name: /^Collapse / });
    const names = await open.evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("aria-label") ?? ""),
    );
    for (const name of names.slice(3)) {
      await table.getByRole("button", { name, exact: true }).click();
    }
    // Folding a group below the fold scrolled the table's own box.
    await page.getByTestId("pivot-scroll").evaluate((box) => {
      box.scrollTop = 0;
    });
    await top();
    await docShot(
      page,
      "report-pivot-income-expenses",
      cardOf(page.getByTestId("pivot-scroll")),
    );
  } finally {
    await api.delete(`/reports/custom/${report.id}`);
  }
});
