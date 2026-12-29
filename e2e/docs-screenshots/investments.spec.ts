import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { apiFor, scrollUnderHeader, waitForReady } from "../readme/session";
import { loadIds, type Ids } from "../readme/ids";
import { loadLookups, security } from "../readme/seed-lookup";
import { showcaseMonth } from "../readme/settings";
import { cardOf, docShot, openDocsSession } from "./capture";
import { chooseIconSelectOption } from "../helpers/select";

// website/docs/investments.md. Dialogs are opened, filled in for the picture,
// and cancelled; nothing is saved.

test.describe.configure({ timeout: 300_000 });

let context: BrowserContext;
let page: Page;
let ids: Ids;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  context = await openDocsSession(browser);
  page = await context.newPage();
  await page.goto("/dashboard");
  ids = await loadIds(apiFor(page));
});

test.afterAll(async () => {
  await context.close();
});

const top = () => page.evaluate(() => window.scrollTo(0, 0));
const chartDrawn = () =>
  expect(page.locator(".recharts-surface").first()).toBeVisible();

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

async function openInvestments(): Promise<void> {
  await go("/investments");
  await expect(
    page.getByRole("heading", { name: /^Portfolio Summary/ }),
  ).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole("heading", { name: "Holdings by Account" }),
  ).toBeVisible();
  await chartDrawn();
  await expect(page.locator(".animate-spin, .animate-pulse")).toHaveCount(0, {
    timeout: 90_000,
  });
  await waitForReady(page);
}

test("investments-page", async () => {
  await openInvestments();
  await top();
  await docShot(page, "investments-page");
});

test("investments-portfolio-summary", async () => {
  await openInvestments();
  const card = cardOf(
    page.getByRole("heading", { name: /^Portfolio Summary/ }),
  );
  await docShot(page, "investments-portfolio-summary", card);
});

test("investments-asset-allocation", async () => {
  await openInvestments();
  const card = cardOf(page.getByRole("heading", { name: /^Asset Allocation/ }));
  await scrollUnderHeader(page, card);
  await docShot(page, "investments-asset-allocation", card);
});

test("investments-value-chart", async () => {
  await openInvestments();
  const card = cardOf(
    page.getByRole("heading", { name: /^Portfolio Value Over Time/ }),
  );
  await scrollUnderHeader(page, card);
  await expect(card.getByRole("status")).toHaveCount(0, { timeout: 30_000 });
  await docShot(page, "investments-value-chart", card);
});

test("investments-performance", async () => {
  await openInvestments();
  const card = cardOf(
    page.getByRole("heading", { name: "Portfolio performance" }),
  );
  await scrollUnderHeader(page, card);
  await docShot(page, "investments-performance", card);
});

test("portfolio-holdings", async () => {
  await openInvestments();
  const card = cardOf(
    page.getByRole("heading", { name: "Holdings by Account" }),
  );
  // Open the first account to show its positions.
  await card.getByRole("button", { name: /^TFSA - Tax Free/ }).click();
  await expect(
    card.getByRole("columnheader", { name: "Symbol" }).first(),
  ).toBeVisible();
  await scrollUnderHeader(page, card);
  await docShot(page, "portfolio-holdings", card);
});

test("investment-transaction-form", async () => {
  await openInvestments();
  await page.getByRole("button", { name: "+ New Transaction" }).click();
  await page.getByRole("button", { name: "Investment Transaction" }).click();
  const dialog = page.getByRole("dialog", {
    name: "New Investment Transaction",
  });
  await expect(dialog).toBeVisible();
  await chooseIconSelectOption(dialog.getByLabel("Brokerage Account"), {
    label: "TFSA - Tax Free - Brokerage",
  });
  // Security is a combobox; its list renders at the page root. Picked by
  // name: the demo's option securities sort among the stocks.
  await dialog.getByRole("textbox", { name: "Security", exact: true }).click();
  await page.locator("[data-option-index]", { hasText: "VFV - " }).click();
  await dialog.getByLabel("Quantity (Shares)").fill("10");
  await dialog.getByLabel("Price per Share").fill("186.72");
  // The fees and taxes editor draws a table from md and a card per line
  // below it; the role query reaches only the one on screen.
  await dialog.getByRole("button", { name: "Add Fee or Tax" }).click();
  await dialog
    .getByRole("textbox", { name: "Amount of fee or tax 1" })
    .fill("9.99");
  await dialog.getByLabel("Quantity (Shares)").click();
  await docShot(page, "investment-transaction-form", dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  // A filled-in form asks ("Unsaved Changes") before it throws the entry away.
  await expect(async () => {
    const discard = page.getByRole("button", { name: "Discard", exact: true });
    if ((await discard.count()) > 0) await discard.click();
    await expect(dialog).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
});

test("investment-dividend-charges", async () => {
  await openInvestments();
  await page.getByRole("button", { name: "+ New Transaction" }).click();
  await page.getByRole("button", { name: "Investment Transaction" }).click();
  const dialog = page.getByRole("dialog", {
    name: "New Investment Transaction",
  });
  await expect(dialog).toBeVisible();
  await chooseIconSelectOption(dialog.getByLabel("Brokerage Account"), {
    label: "TFSA - Tax Free - Brokerage",
  });
  await dialog.getByLabel("Transaction Type").selectOption("DIVIDEND");
  await dialog.getByRole("textbox", { name: "Security", exact: true }).click();
  await page.locator("[data-option-index]", { hasText: "VFV - " }).click();
  await dialog.getByLabel("Gross Amount").fill("100");
  // The picker's list renders at the page root.
  await dialog.getByRole("textbox", { name: "Income Category" }).click();
  await page
    .locator("[data-option-index]", { hasText: "Investment Income" })
    .first()
    .click();
  // Three taxes withheld from the one dividend, as a foreign broker reports them.
  const taxes = [
    ["15.00", "Foreign withholding tax"],
    ["9.40", "Capital gains tax"],
    ["0.60", "Solidarity surcharge"],
  ];
  for (const [index, [amount, memo]] of taxes.entries()) {
    await dialog.getByRole("button", { name: "Add Fee or Tax" }).click();
    await dialog
      .getByRole("combobox", { name: `Type of fee or tax ${index + 1}` })
      .selectOption("TAX");
    await dialog
      .getByRole("textbox", { name: `Amount of fee or tax ${index + 1}` })
      .fill(amount);
    await dialog
      .getByRole("textbox", { name: `Memo of fee or tax ${index + 1}` })
      .fill(memo);
  }
  await expect(dialog.getByLabel("Net deposited")).toHaveValue(/^75(\.0+)?$/);
  await dialog.getByLabel("Gross Amount").click();
  await docShot(page, "investment-dividend-charges", dialog);
  await discard(dialog);
});

/** Cancel a dialog, discarding what was filled in when the form asks. */
async function discard(dialog: Locator): Promise<void> {
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(async () => {
    const button = page.getByRole("button", { name: "Discard", exact: true });
    if ((await button.count()) > 0) await button.click();
    await expect(dialog).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

test("investment-quick-fill", async () => {
  await openInvestments();
  await page.getByRole("button", { name: "+ New Transaction" }).click();
  await page.getByRole("button", { name: "Investment Transaction" }).click();
  const dialog = page.getByRole("dialog", {
    name: "New Investment Transaction",
  });
  await expect(dialog).toBeVisible();
  await chooseIconSelectOption(dialog.getByLabel("Brokerage Account"), {
    label: "TFSA - Tax Free - Brokerage",
  });
  await dialog
    .getByRole("button", { name: "Show recent transactions for this account" })
    .click();
  const history = page.getByRole("dialog", { name: "Recent transactions" });
  await expect(history.getByRole("listitem").first()).toBeVisible({
    timeout: 30_000,
  });
  await waitForReady(page);
  await docShot(page, "investment-quick-fill", dialog);
  // The history button opens and closes the list.
  await dialog
    .getByRole("button", { name: "Show recent transactions for this account" })
    .click();
  await expect(history).toHaveCount(0);
  await discard(dialog);
});

test("investment-duplicate-form", async () => {
  await openInvestments();
  // A dividend: the repeat entry a duplicate saves the most typing on.
  const row = page.getByRole("row", { name: /Dividend/ }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.scrollIntoViewIfNeeded();
  await row.getByRole("button", { name: "Duplicate" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Duplicate Investment Transaction",
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "Security", exact: true }),
  ).not.toHaveValue("");
  await waitForReady(page);
  await docShot(page, "investment-duplicate-form", dialog);
  await discard(dialog);
  await top();
});

/**
 * Tick (or untick) the two accounts held in the reporting currency in the
 * account filter. The list closes again if the page re-renders while the
 * accounts finish loading, so the whole open-and-tick step is retried as one
 * unit. The filter's button reads "All Investment Accounts" or "2 selected".
 */
async function filterToCadAccounts(on: boolean): Promise<void> {
  const rrsp = page.getByRole("checkbox", { name: "RRSP - Retirement" });
  const tfsa = page.getByRole("checkbox", { name: "TFSA - Tax Free" });
  await expect(async () => {
    if ((await rrsp.count()) === 0) {
      await page
        .getByRole("main")
        .getByRole("button", { name: /^All Investment Accounts$|selected$/ })
        .first()
        .click();
    }
    await rrsp.setChecked(on, { timeout: 3_000 });
    await tfsa.setChecked(on, { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await page.keyboard.press("Escape");
}

/** The register in calendar view, on the showcase month, with both value layers. */
async function openCalendar(): Promise<void> {
  await openInvestments();
  // Only the accounts held in the reporting currency: a calendar that must add
  // in another currency withholds its totals where no exchange rate is stored.
  await filterToCadAccounts(true);
  await expect(
    page.getByRole("heading", { name: /^Portfolio Summary \(/ }),
  ).toBeVisible();
  await waitForReady(page);
  const grid = page.getByRole("grid");
  await expect(async () => {
    const calendar = page.getByRole("button", {
      name: "Calendar",
      exact: true,
    });
    if ((await calendar.getAttribute("aria-pressed")) !== "true") {
      await calendar.click();
    }
    await expect(grid).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  for (let i = 0; i < showcaseMonth().monthsBack; i++) {
    await page.getByRole("button", { name: "Previous month" }).click();
  }
  // The layers are remembered, so each is switched on only if it is off.
  for (const name of ["Values", "Daily change"]) {
    const layer = page
      .getByRole("group", { name: "Layers" })
      .getByRole("button", { name, exact: true });
    if ((await layer.getAttribute("aria-pressed")) !== "true")
      await layer.click();
    await expect(layer).toHaveAttribute("aria-pressed", "true");
  }
  await expect(grid).toContainText("%");
  await waitForReady(page);
}

/** Put the page back as the other pictures expect it: every account, in the table view. */
async function closeCalendar(): Promise<void> {
  await page.keyboard.press("Escape");
  await top();
  await filterToCadAccounts(false);
  await page.getByRole("button", { name: "Table", exact: true }).click();
}

test("investments-filters", async () => {
  await openInvestments();
  const button = page.getByRole("button", { name: /^Filters/ });
  await button.click();
  const panel = page.getByRole("region", { name: "Filters" });
  await panel.getByRole("button", { name: /^Action/ }).click();
  await panel.getByRole("button", { name: "Dividend", exact: true }).click();
  await panel.getByRole("button", { name: /^Date/ }).click();
  await panel
    .getByRole("button", { name: "Last 365 Days", exact: true })
    .click();
  await waitForReady(page);
  await scrollUnderHeader(page, button);
  await docShot(page, "investments-filters");
  await panel.getByRole("button", { name: "Clear all" }).click();
  await panel.getByRole("button", { name: "Close filters" }).click();
});

test("investments-calendar", async () => {
  await openCalendar();
  await scrollUnderHeader(page, page.getByRole("group", { name: "Layers" }));
  await docShot(page, "investments-calendar");
  await closeCalendar();
});

test("investments-daily-movement", async () => {
  await openCalendar();
  await page
    .getByRole("button", { name: "Show what moved on this day" })
    .last()
    .click();
  const dialog = page.getByRole("dialog", { name: /^What moved on/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Market movement")).toBeVisible({
    timeout: 30_000,
  });
  await expect(dialog.locator(".animate-spin, .animate-pulse")).toHaveCount(0);
  await docShot(page, "investments-daily-movement", dialog);
  await closeCalendar();
});

test("securities-list", async () => {
  await go("/securities");
  await expect(
    page.getByRole("heading", { name: "Securities", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: /VOO/ })).toBeVisible();
  await docShot(page, "securities-list");
});

test("security-form", async () => {
  await go("/securities");
  await page
    .getByRole("row", { name: /VOO/ })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Edit Security" }),
  ).toBeVisible();
  await waitForReady(page);
  await docShot(page, "security-form", dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});

test("security-detail", async () => {
  await go(`/securities/${ids.voo}`);
  await expect(
    page.getByRole("heading", { name: "Key information" }),
  ).toBeVisible({
    timeout: 30_000,
  });
  await chartDrawn();
  await waitForReady(page);
  await top();
  await docShot(page, "security-detail");
});

test("security-price-history", async () => {
  await go(`/securities/${ids.voo}?tab=prices`);
  const tabs = page.getByRole("tablist", { name: "Security sections" });
  await expect(tabs).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "+ Add Price" })).toBeVisible();
  await waitForReady(page);
  await scrollUnderHeader(page, tabs);
  await docShot(page, "security-price-history");
});

test("security-split-history", async () => {
  // Apple's own splits, drawn from a fixture: only an import writes an entry
  // that says it came from Microsoft Money.
  const aapl = security(await loadLookups(apiFor(page)), "AAPL").id;
  const entry = (id: string, splitDate: string, newShares: number, source: string) => ({
    id,
    securityId: aapl,
    splitDate,
    newShares,
    oldShares: 1,
    source,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.route(/\/api\/v1\/securities\/[^/]+\/splits$/, (route) =>
    route.fulfill({
      json: [
        entry("split-2020", "2020-08-31", 4, "MANUAL"),
        entry("split-2014", "2014-06-09", 7, "MICROSOFT_MONEY"),
        entry("split-2005", "2005-02-28", 2, "MICROSOFT_MONEY"),
      ],
    }),
  );
  await go(`/securities/${aapl}?tab=transactions`);
  const card = page.getByRole("region", { name: "Split history" });
  await expect(card.getByText("7:1")).toBeVisible({ timeout: 30_000 });
  await card.scrollIntoViewIfNeeded();
  await waitForReady(page);
  await docShot(page, "security-split-history", card);
});

test("investments-floating-bar", async () => {
  await openInvestments();
  // Scroll the title and its account picker away; the bar pins to the top.
  const floating = page.getByTestId("investments-floating-bar");
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect(floating).toHaveAttribute("aria-hidden", "false", {
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  await floating.evaluate((el) =>
    Promise.all(el.getAnimations().map((animation) => animation.finished)),
  );
  await waitForReady(page);
  await docShot(page, "investments-floating-bar", undefined, {
    floatingBars: true,
  });
  await top();
});

// Stock options. The demo data holds the pictured state: a call on AAPL bought
// to open in the US Stock Portfolio, and an employee option grant on MSFT in the
// same account, partly vested and exercised once
// (backend/src/database/demo-seed-data/options.ts). Each form is filled in for
// the picture and discarded.

/** The demo's traded call, whose OCC symbol moves with the seed's date. */
async function demoCallSymbol(): Promise<string> {
  const securities = await apiFor(page).get<
    { symbol: string; securityType: string | null }[]
  >("/securities");
  const call = securities.find((s) => s.securityType === "OPTION");
  if (!call) {
    throw new Error("The demo data has no traded option; run the demo seed from this branch.");
  }
  return call.symbol;
}

/**
 * The US Stock Portfolio's brokerage, picked by id: in a CAD-reporting demo its
 * option reads with its currency, so a label match would depend on that.
 */
async function usBrokerageId(): Promise<string> {
  const accounts = await apiFor(page).get<{ id: string; name: string }[]>(
    "/accounts",
  );
  const account = accounts.find(
    (a) => a.name === "US Stock Portfolio - Brokerage",
  );
  if (!account) throw new Error("The demo data has no US Stock Portfolio.");
  return account.id;
}

/** The Employee options panel, scrolled under the header. */
async function employeeOptionsPanel(): Promise<Locator> {
  await openInvestments();
  const panel = page.getByTestId("employee-options-panel");
  await expect(panel.getByTestId("count-granted").first()).toBeVisible({
    timeout: 30_000,
  });
  await scrollUnderHeader(page, panel);
  await waitForReady(page);
  return panel;
}

test("option-exercise-form", async () => {
  const symbol = await demoCallSymbol();
  await openInvestments();
  await page.getByRole("button", { name: "+ New Transaction" }).click();
  await page.getByRole("button", { name: "Investment Transaction" }).click();
  const dialog = page.getByRole("dialog", {
    name: "New Investment Transaction",
  });
  await expect(dialog).toBeVisible();
  await chooseIconSelectOption(dialog.getByLabel("Brokerage Account"), {
    value: await usBrokerageId(),
  });
  await dialog.getByRole("textbox", { name: "Security", exact: true }).click();
  await page.getByText(`${symbol} - `, { exact: false }).first().click();
  await dialog.getByLabel("Transaction Type").selectOption("EXERCISE");
  await dialog.getByLabel("Contracts").fill("1");
  await expect(dialog.getByTestId("exercise-summary")).toContainText(
    "Buys 100 AAPL at the strike",
  );
  await dialog.getByLabel("Contracts").click();
  await waitForReady(page);
  await docShot(page, "option-exercise-form", dialog);
  await discard(dialog);
});

test("employee-options-panel", async () => {
  const panel = await employeeOptionsPanel();
  await docShot(page, "employee-options-panel", panel);
  await top();
});

test("employee-option-grant-form", async () => {
  const panel = await employeeOptionsPanel();
  await panel.getByRole("button", { name: "Add a grant" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Add an employee option grant",
  });
  await expect(dialog).toBeVisible();
  await chooseIconSelectOption(dialog.getByLabel("Account", { exact: true }), {
    value: await usBrokerageId(),
  });
  // The demo user's dates are YYYY-MM-DD. Dated 1 March of this year, so the
  // preview lists a schedule still to come, and named for that year.
  const year = new Date().getFullYear();
  await dialog.getByLabel("Name", { exact: true }).fill(`${year} option grant`);
  await dialog.getByRole("textbox", { name: "Company stock" }).click();
  await page.getByText("MSFT - ", { exact: false }).first().click();
  await dialog.getByLabel("Grant date").fill(`${year}-03-01`);
  await dialog.getByLabel("Grant date").press("Tab");
  await dialog.getByLabel("Expiration date").fill(`${year + 10}-03-01`);
  await dialog.getByLabel("Expiration date").press("Tab");
  await dialog.getByLabel("Options granted").fill("400");
  await dialog.getByLabel("Strike price").fill("410");
  await expect(dialog.getByTestId("vesting-preview")).toBeVisible();
  await dialog.getByLabel("Name", { exact: true }).click();
  await waitForReady(page);
  await docShot(page, "employee-option-grant-form", dialog);
  await discard(dialog);
  await top();
});

test("employee-option-exercise-form", async () => {
  const panel = await employeeOptionsPanel();
  // Each grant's Exercise button is named for its grant.
  await panel.getByRole("button", { name: /^Exercise / }).first().click();
  const dialog = page.getByRole("dialog", {
    name: "Exercise employee options",
  });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Options to exercise").fill("10");
  // Filled in from the company stock's close when the day has one; the
  // capture may run on a weekend, so the picture states one.
  await dialog.getByLabel("Market price").fill("405.20");
  await dialog.getByLabel("Commission (on the purchase)").fill("9.99");
  await expect(dialog.getByTestId("employee-exercise-summary")).toBeVisible();
  await dialog.getByLabel("Options to exercise").click();
  await waitForReady(page);
  await docShot(page, "employee-option-exercise-form", dialog);
  await discard(dialog);
  await top();
});
