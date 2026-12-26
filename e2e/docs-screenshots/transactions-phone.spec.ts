import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import {
  apiFor,
  open,
  scrollUnderHeader,
  waitForReady,
} from "../readme/session";
import { loadIds, type Ids } from "../readme/ids";
import { docShot, openDocsSession } from "./capture";

// website/docs/transactions.md: on a phone the register is a list of cards, and
// narrowed to one account it hands the header "Transactions - <account>" and
// the account menu once the page title scrolls away. Nothing is saved.

let context: BrowserContext;
let page: Page;
let ids: Ids;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  context = await openDocsSession(browser, "phone");
  await context.addInitScript(() => {
    for (const key of Object.keys(window.localStorage)) {
      if (
        key.startsWith("transactions.") ||
        key.startsWith("monize-transactions-")
      )
        window.localStorage.removeItem(key);
    }
  });
  page = await context.newPage();
  await page.goto("/dashboard");
  ids = await loadIds(apiFor(page));
});

test.beforeEach(() => {
  test.setTimeout(300_000);
});

test.afterAll(async () => {
  await context.close();
});

// Also the marketing page's picture of the phone layout (website/index.html).
test("transactions-phone-list", async () => {
  await open(page, "/transactions");
  const tagged = page.getByText("Coffee run").first();
  await expect(tagged).toBeVisible();
  // Leave room above for the rest of the card: the tag is its last line.
  await scrollUnderHeader(page, tagged, 72);
  await docShot(page, "transactions-phone-list");
});

test("transactions-phone-header", async () => {
  await expect(async () => {
    await page.goto(`/transactions?accountId=${ids.chequing}`);
    await expect(page.getByText("Current Balance").first()).toBeVisible({
      timeout: 30_000,
    });
  }).toPass({ timeout: 120_000 });
  await expect(page.locator(".animate-spin, .animate-pulse")).toHaveCount(0, {
    timeout: 90_000,
  });
  await waitForReady(page);

  // Scroll the page title up behind the header.
  const header = page.locator("header").first();
  const collapsed = header.getByTestId("collapsed-header-title");
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect(collapsed).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(collapsed).toContainText("Transactions");

  await header
    .getByRole("button", { name: "Switch to another account" })
    .click();
  await expect(page.getByRole("menu")).toBeVisible();
  await waitForReady(page);
  await docShot(page, "transactions-phone-header");
  await page.keyboard.press("Escape");
});

test("transaction-form-phone", async () => {
  const dialog = page.getByRole("dialog", { name: "New Transaction" });
  await expect(async () => {
    await page.goto("/transactions");
    // The + opens Quick Add on a phone; the full form is one tap further.
    await page
      .getByTestId("mobile-tab-bar")
      .getByRole("button", { name: "Quick Add", exact: true })
      .click({ timeout: 10_000 });
    await page
      .getByRole("dialog", { name: "Quick Add" })
      .getByRole("button", { name: "Full Form", exact: true })
      .click({ timeout: 10_000 });
    await expect(
      dialog.getByRole("button", { name: "Create Transaction", exact: true }),
    ).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
  const more = dialog.getByRole("button", { name: "More", exact: true });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(dialog.getByLabel("Status")).toBeHidden();
  await dialog
    .getByRole("button", { name: "Create Transaction", exact: true })
    .scrollIntoViewIfNeeded();
  await waitForReady(page);
  await docShot(page, "transaction-form-phone");
});
