import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { apiFor, scrollUnderHeader, waitForReady } from "../readme/session";
import { STATE_FILE } from "../readme/settings";
import { E2E_DEFAULT_PASSWORD } from "../helpers/credentials";
import { createAccount, createTag } from "../helpers/factories";
import { docShot, openDocsSession, openFreshDocsUser } from "./capture";

// website/docs/tags.md. The tags, the tagged transactions and the rules are
// the showcase data readme/01-seed.spec.ts adds (readme/seed-tags-rules.ts).
// The New Tag dialog is filled in and closed without saving.

// A first visit to a route compiles it on the development server: minutes, not seconds.
test.describe.configure({ timeout: 360_000 });

let context: BrowserContext;
let page: Page;
let lisbonTag: string;
let coffeeRule: string;

interface Named {
  id: string;
  name: string;
}

test.beforeAll(async ({ browser }) => {
  context = await openDocsSession(browser);
  page = await context.newPage();
  await page.goto("/dashboard");
  const api = apiFor(page);
  const [tags, rules] = await Promise.all([
    api.get<Named[]>("/tags"),
    api.get<Named[]>("/transaction-rules"),
  ]);
  const tag = tags.find((t) => t.name === "trip:Lisbon");
  const rule = rules.find((r) => r.name === "Coffee runs");
  if (!tag || !rule)
    throw new Error(
      "The showcase tags and rules are missing: run readme/01-seed.spec.ts.",
    );
  lisbonTag = tag.id;
  coffeeRule = rule.id;
});

/**
 * Keep the shared session file current. The server rotates the sign-in cookies
 * as a context refreshes them, so a later context (the next file, or a worker
 * restarted after a failure) would otherwise start from cookies that no longer
 * work.
 */
const saveSession = () =>
  context.storageState({ path: STATE_FILE }).catch(() => undefined);

test.afterEach(saveSession);

test.afterAll(async () => {
  await saveSession();
  await context.close();
});

/**
 * Open `path` and wait for it to settle. The development server compiles a
 * route on its first visit, and the service worker answers a navigation that
 * takes too long with its offline page, so a first attempt can land there.
 * `ready`, when given, is what the page shows once its data has loaded.
 */
async function go(p: Page, path: string, ready?: Locator): Promise<void> {
  await expect(async () => {
    await p.goto(path);
    await expect(p.getByRole("main").first()).toBeVisible({ timeout: 20_000 });
    // A request the busy server dropped shows an error card: load the page again.
    if (ready) await expect(ready).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 300_000 });
  await waitForReady(p);
}

test("tags-page", async () => {
  await go(page, "/tags");
  await expect(page.getByText("trip:Lisbon")).toBeVisible();
  await docShot(page, "tags-page");
});

test("tags-form", async () => {
  await go(page, "/tags");
  await page.getByRole("button", { name: "+ New Tag" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "New Tag" })).toBeVisible();
  await dialog.getByLabel("Tag Name").fill("trip:Banff");
  await dialog.getByRole("button", { name: "Teal" }).click();
  // Choose the icon through the picker's search, as a reader would.
  await dialog.getByRole("button", { name: "Icon" }).click();
  await page.getByRole("searchbox", { name: "Search icons" }).fill("mountain");
  await page.getByRole("searchbox", { name: "Search icons" }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Icon" })).toBeHidden();
  await docShot(page, "tags-form", dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("tags-rule-editor", async () => {
  await go(page, `/rules/${coffeeRule}`);
  await expect(page.getByText("Coffee run").first()).toBeVisible({
    timeout: 30_000,
  });
  await waitForReady(page);
  // The If and Then sections: the payees it matches and the tag it adds.
  await scrollUnderHeader(
    page,
    page.getByRole("heading", { name: "If", exact: true }),
  );
  await docShot(page, "tags-rule-editor");
});

test("tags-filtered-transactions", async () => {
  await go(page, `/transactions?tagIds=${lisbonTag}`);
  await expect(
    page.getByRole("main").getByText("Hotel Avenida Palace").first(),
  ).toBeVisible({
    timeout: 30_000,
  });
  await waitForReady(page);
  // The filter chip and the rows, below the monthly chart. From the favourites
  // row down: from the filter button, the header would cut that row in half.
  await scrollUnderHeader(
    page,
    page.getByRole("group", { name: "Favourites", exact: true }),
  );
  await docShot(page, "tags-filtered-transactions");
});

// An account of its own: its tags are the guide's Cost Centre and Project
// example, which the demo ledger's pictures should not gain.
test("tags-key-fields", async ({ browser }) => {
  const reader = await openFreshDocsUser(browser, {
    email: "robin.lee@monize.example",
    firstName: "Robin",
    lastName: "Lee",
    password: E2E_DEFAULT_PASSWORD,
  });
  try {
    const own = await reader.context.newPage();
    await own.goto("/dashboard");
    const api = apiFor(own);
    const account = await createAccount(api, { name: "Everyday Chequing" });
    const tagIds: string[] = [];
    for (const name of [
      "Cost Centre:Family",
      "Cost Centre:Home office",
      "Project:Holiday Japan",
      "Project:Kitchen",
      "Vehicle:Camper van",
      "Reimbursable",
    ]) {
      tagIds.push((await createTag(api, { name })).id);
    }
    // A key has its field once a transaction carries one of its tags.
    await api.post("/transactions", {
      accountId: account.id,
      amount: -24,
      currencyCode: "USD",
      payeeName: "Corner Hardware",
      transactionDate: "2026-01-15",
      tagIds,
    });

    const dialog = own.getByRole("dialog", { name: "New Transaction" });
    const project = dialog.getByRole("group", { name: "Project" });
    await go(own, "/transactions");
    await expect(async () => {
      if ((await dialog.count()) === 0)
        await own.getByRole("button", { name: "+ New Transaction" }).click();
      await expect(project).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 60_000 });

    const costCentre = dialog
      .getByRole("group", { name: "Cost Centre" })
      .getByRole("button");
    await costCentre.click();
    await own.getByRole("checkbox", { name: "Family" }).check();
    await costCentre.click();
    // Project's list, open on its own values.
    await project.getByRole("button").click();
    await own.getByRole("checkbox", { name: "Holiday Japan" }).check();
    await waitForReady(own);
    await docShot(own, "tags-key-fields", dialog);
  } finally {
    await reader.close();
  }
});
