import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { apiFor, scrollUnderHeader, waitForReady } from "../readme/session";
import { chooseIconSelectOption } from "../helpers/select";
import { cardOf, docShot, openDocsSession } from "./capture";

// website/docs/bills-and-deposits.md: the page, its forecast and list, the
// calendar view, and the schedule, post and occurrence dialogs. Every dialog
// is left with Cancel or Escape: nothing is posted, skipped or saved.

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  // Signing in loads the dashboard, which a busy development server can be slow to serve.
  test.setTimeout(300_000);
  context = await openDocsSession(browser);
  page = await context.newPage();
  await estimateTheHydroBill();
  // The list shows one bill whose next occurrence posts itself although the
  // bill is posted by hand, and one the other way round.
  await setNextOccurrenceAutoPost("Car Insurance", true);
  await setNextOccurrenceAutoPost("Gym Membership", false);
});

interface ScheduleRow {
  id: string;
  name: string;
  accountId: string;
  payeeId: string | null;
  categoryId: string | null;
  amountIsEstimated?: boolean;
  nextDueDate: string;
  nextOverride?: { id: string; autoPost?: boolean | null } | null;
}

/**
 * Give the named demo bill's next occurrence its own auto-post choice, through
 * the Edit Occurrence endpoints the dialog uses. Idempotent: an existing
 * override of that occurrence is updated in place.
 */
async function setNextOccurrenceAutoPost(
  name: string,
  autoPost: boolean,
): Promise<void> {
  const api = apiFor(page);
  const schedules = await api.get<ScheduleRow[]>("/scheduled-transactions");
  const bill = schedules.find((s) => s.name === name);
  if (!bill) throw new Error(`The demo data has no ${name} bill`);
  if (bill.nextOverride) {
    if (bill.nextOverride.autoPost === autoPost) return;
    await api.patch(
      `/scheduled-transactions/${bill.id}/overrides/${bill.nextOverride.id}`,
      { autoPost },
    );
    return;
  }
  const date = String(bill.nextDueDate).slice(0, 10);
  await api.post(`/scheduled-transactions/${bill.id}/overrides`, {
    originalDate: date,
    overrideDate: date,
    autoPost,
  });
}

/**
 * The demo's Hydro Bill with the Estimate option on (issue #2096), so the
 * pictures show an estimated bill. The demo holds twelve months of Hydro One
 * payments; the year before them, at the same seasonal shape and 5% cheaper,
 * is added once, so the estimate has two years to find the season in.
 */
async function estimateTheHydroBill(): Promise<void> {
  const api = apiFor(page);
  const schedules = await api.get<ScheduleRow[]>("/scheduled-transactions");
  const hydro = schedules.find((s) => s.name === "Hydro Bill");
  if (!hydro || !hydro.payeeId || !hydro.categoryId) {
    throw new Error(
      "The demo data has no Hydro Bill with a payee and category",
    );
  }
  if (hydro.amountIsEstimated) return;
  const today = new Date();
  for (let back = 13; back <= 24; back++) {
    const date = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 12),
    );
    // The demo's own shape: winter November to March, summer June to September.
    const month = date.getUTCMonth();
    const base =
      month >= 10 || month <= 2 ? 140 : month >= 5 && month <= 8 ? 95 : 110;
    await api.post("/transactions", {
      accountId: hydro.accountId,
      payeeId: hydro.payeeId,
      categoryId: hydro.categoryId,
      amount: -Math.round(base * 0.95 * 100) / 100,
      currencyCode: "CAD",
      transactionDate: date.toISOString().slice(0, 10),
      description: "Monthly electricity",
      // Over a year old, so long since reconciled. Left uncleared, they fill the
      // reconciling picture with rows marked "Missed".
      status: "RECONCILED",
    });
  }
  // A payment website too (issue #2647), so the post dialog shows its link.
  await api.patch(`/scheduled-transactions/${hydro.id}`, {
    amountIsEstimated: true,
    paymentWebsite: "hydroone.com",
  });
}

// A busy development server can take minutes over one picture.
test.beforeEach(() => {
  test.setTimeout(300_000);
});

test.afterAll(async () => {
  await context.close();
});

/**
 * Open `path` and wait for it to settle. Under load the app's start-up check
 * can give up before the server answers and show "Unable to connect"; the
 * page is then simply loaded again.
 */
/**
 * Nothing still loading. A busy development server can keep a spinner turning
 * for longer than the usual wait, so this one is generous.
 */
async function settled(): Promise<void> {
  await expect(page.locator(".animate-spin, .animate-pulse")).toHaveCount(0, {
    timeout: 90_000,
  });
  await waitForReady(page);
}

async function openPage(path: string): Promise<void> {
  await expect(async () => {
    await page.goto(path);
    await expect(page.getByRole("main").first()).toBeVisible({
      timeout: 30_000,
    });
  }).toPass({ timeout: 120_000 });
  await settled();
}

const chartDrawn = () =>
  expect(page.locator(".recharts-surface").first()).toBeVisible({
    timeout: 30_000,
  });

async function openBills(): Promise<void> {
  await openPage("/bills");
  await expect(page.getByRole("row", { name: /Spotify/ }).first()).toBeVisible({
    timeout: 60_000,
  });
  await chartDrawn();
  await settled();
}

/** A row's action button, clicked until its dialog opens (hydration can eat the first). */
async function openFromRow(
  rowName: RegExp,
  action: string,
  dialogName: string,
): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: dialogName });
  await expect(async () => {
    if ((await dialog.count()) === 0) {
      await page
        .getByRole("row", { name: rowName })
        .first()
        .getByRole("button", { name: action })
        .click();
    }
    await expect(dialog).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  return dialog;
}

/** Leave a dialog unsaved: Cancel, and Discard if it asks. */
async function cancel(dialog: Locator): Promise<void> {
  const discard = page.getByRole("button", { name: "Discard", exact: true });
  await expect(async () => {
    if ((await discard.count()) > 0) {
      await discard.click({ timeout: 5_000 });
    } else if ((await dialog.count()) > 0) {
      await dialog
        .getByRole("button", { name: "Cancel", exact: true })
        .last()
        .click({ timeout: 5_000 });
    }
    await expect(dialog).toHaveCount(0, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

test("bills-deposits-page", async () => {
  await openBills();
  await docShot(page, "bills-deposits-page");
});

test("cash-flow-forecast", async () => {
  await openBills();
  const card = cardOf(
    page.getByRole("heading", { name: "Cash Flow Forecast" }),
  );
  await docShot(page, "cash-flow-forecast", card);
});

/**
 * A What If plan to look at: the gym given up, and a car payment taken on.
 * It lives in this context's browser storage and is never applied. Built once
 * and kept: the next picture opens the page on the stored plan.
 */
async function openWhatIfPlan(): Promise<Locator> {
  await openBills();
  await page.getByRole("button", { name: "6M", exact: true }).click();
  const planner = page.getByRole("region", { name: "What If?" });
  const bar = planner.getByRole("button", { name: /^What If\?/ });
  await expect(async () => {
    if ((await bar.getAttribute("aria-expanded")) !== "true") await bar.click();
    await expect(
      planner.getByRole("button", { name: "Change a Bill" }),
    ).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const plan = planner.getByRole("list", { name: "Changes in this plan" });
  if ((await plan.count()) > 0) return planner;

  await planner.getByRole("button", { name: "Change a Bill" }).click();
  const change = planner.getByRole("form", { name: "Change a Bill" });
  await change
    .getByLabel("Bill or Deposit")
    .selectOption({ label: "Gym Membership" });
  await change.getByRole("button", { name: "From Then On" }).click();
  await change.getByLabel("Stop from this payment on").check();
  await change.getByRole("button", { name: "Add to Plan" }).click();

  await planner.getByRole("button", { name: "Add Something New" }).click();
  const added = planner.getByRole("form", { name: "Add Something New" });
  await added.getByLabel("Name", { exact: true }).fill("Car Payment");
  await added.getByLabel("Amount", { exact: true }).fill("620");
  await chooseIconSelectOption(added.getByLabel("Account", { exact: true }), {
    label: /Chequing/,
  });
  await added.getByLabel("Frequency").selectOption({ label: "Monthly" });
  await added.getByRole("button", { name: "Add to Plan" }).click();
  await expect(plan.getByRole("listitem")).toHaveCount(2);
  return planner;
}

test("what-if-planner", async () => {
  const planner = await openWhatIfPlan();
  // The chart and the planner under it, in one window.
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width, height: 1200 });
  await settled();
  await scrollUnderHeader(
    page,
    page.getByRole("heading", { name: "Cash Flow Forecast" }),
  );
  await expect(planner).toBeInViewport({ ratio: 1 });
  await docShot(page, "what-if-planner");
  await page.setViewportSize(viewport);
});

test("what-if-apply", async () => {
  const planner = await openWhatIfPlan();
  await planner.getByRole("button", { name: "Review and Apply" }).click();
  const dialog = page.getByRole("dialog", { name: "Review and Apply" });
  await expect(
    dialog.getByRole("button", { name: "Apply 2 Changes" }),
  ).toBeVisible();
  await docShot(page, "what-if-apply", dialog);
  await cancel(dialog);
});

test("bills-list", async () => {
  await openBills();
  const list = cardOf(page.getByRole("table"));
  // The whole page in one window: scrolled to, a list taller than the window
  // has the app's header across its toolbar.
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width, height: 2400 });
  await settled();
  await docShot(page, "bills-list", list);
  await page.setViewportSize(viewport);
});

test("bills-filters", async () => {
  await openBills();
  await page.getByRole("button", { name: /^Filters/ }).click();
  const panel = page.getByRole("region", { name: "Filters" });
  await panel.getByRole("button", { name: /^Schedule type/ }).click();
  await panel.getByRole("button", { name: /^Bills/ }).click();
  await panel.getByRole("button", { name: /^Category/ }).click();
  await panel
    .getByRole("textbox", { name: "Find a category" })
    .fill("Entertainment");
  await panel
    .getByRole("checkbox", { name: /Entertainment/ })
    .first()
    .check();
  await settled();
  await scrollUnderHeader(
    page,
    page.getByRole("combobox", { name: "Search", exact: true }),
  );
  await docShot(page, "bills-filters");
  await panel.getByRole("button", { name: "Clear all" }).click();
  await panel.getByRole("button", { name: "Close filters" }).click();
});

test("bills-calendar", async () => {
  await openBills();
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  const today = page.getByRole("button", { name: "Today", exact: true });
  await expect(today).toBeVisible();
  // The demo bills fall due early next month.
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByText("Spotify").first()).toBeVisible();
  await settled();
  await scrollUnderHeader(page, today);
  await docShot(page, "bills-calendar");
  await page.getByRole("button", { name: "Table", exact: true }).click();
});

test("scheduled-transaction-form", async () => {
  await openBills();
  const dialog = page.getByRole("dialog", {
    name: "New Scheduled Transaction",
  });
  await expect(async () => {
    if ((await dialog.count()) === 0) {
      await page.getByRole("button", { name: "+ New Schedule" }).click();
    }
    await expect(dialog.getByText("Frequency").first()).toBeVisible({
      timeout: 5_000,
    });
  }).toPass({ timeout: 60_000 });
  await settled();
  await docShot(page, "scheduled-transaction-form", dialog);
  await cancel(dialog);
});

test("bills-post-transaction", async () => {
  await openBills();
  // The estimated bill: the dialog opens on this month's estimate.
  const dialog = await openFromRow(
    /Hydro Bill/,
    "Post Transaction",
    "Post Transaction",
  );
  await expect(dialog.getByText("Transaction Date")).toBeVisible();
  await settled();
  await docShot(page, "bills-post-transaction", dialog);
  await cancel(dialog);
});

test("bills-edit-occurrence", async () => {
  await openBills();
  const picker = await openFromRow(
    /Hydro Bill/,
    "Edit Occurrence",
    "Select Occurrence Date",
  );
  await picker.getByRole("button", { name: /Next Due/ }).click();
  const editor = page.getByRole("dialog", { name: "Edit Occurrence" });
  await expect(editor.getByText("Occurrence Date")).toBeVisible();
  await settled();
  await docShot(page, "bills-edit-occurrence", editor);
  await cancel(editor);
});

test("scheduled-transaction-estimate", async () => {
  await openBills();
  const dialog = await openFromRow(
    /Hydro Bill/,
    "Edit Schedule",
    "Edit Scheduled Transaction",
  );
  await expect(
    dialog.getByText(/Auto-calculated from payment history/),
  ).toBeVisible({
    timeout: 30_000,
  });
  await settled();
  await docShot(page, "scheduled-transaction-estimate", dialog);
  await cancel(dialog);
});
