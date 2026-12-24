import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { apiFor, scrollUnderHeader, waitForReady } from "../readme/session";
import type { ApiClient } from "../helpers/api";
import { STATE_FILE } from "../readme/settings";
import { loadTransactions, type TransactionRow } from "../readme/seed-lookup";
import { docShot, openDocsSession } from "./capture";

// website/docs/deliveries.md. The demo data has no deliveries and the capture
// stack has no mailbox, so this file starts tracking by hand through the API
// on four purchases already in the demo register: an Amazon.ca order that is
// out for delivery, a Best Buy order in transit, an IKEA order delivered and a
// Shoppers Drug Mart order waiting to be picked up in store (no tracking number
// and no carrier). A purchase tracked on an earlier run is found again by its
// tracking number, the pickup by being the Shoppers Drug Mart purchase that
// tracks a delivery with none, and given its events only when it has no
// delivery yet, so the second theme's run and every later run change nothing.
// No dialog is saved. The Deliveries tab's "Unmatched emails" section needs
// stored emails, which the API cannot create, so it shows its empty state.

// A first visit to a route compiles it on the development server: minutes, not seconds.
test.describe.configure({ timeout: 360_000 });

let context: BrowserContext;
let page: Page;
let seeded: Seeded;

test.beforeAll(async ({ browser }) => {
  context = await openDocsSession(browser);
  page = await context.newPage();
  await page.goto("/dashboard");
  seeded = await seedDeliveries(page);
});

/** Keep the shared session file current (see warranties.spec.ts). */
const saveSession = () =>
  context.storageState({ path: STATE_FILE }).catch(() => undefined);

test.afterAll(async () => {
  await saveSession();
  await context.close();
});

test.afterEach(async () => {
  await saveSession();
  await page.setViewportSize({ width: 1600, height: 1000 });
});

interface DeliveryRow {
  id: string;
  transactionId: string;
  trackingNumber: string | null;
}

interface Seeded {
  outForDelivery: TransactionRow;
  inTransit: TransactionRow;
}

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number, hour = 10) => {
  const d = new Date(Date.now() - days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
const today = () => new Date().toISOString().slice(0, 10);

/** The newest row of `payee` before `onOrBefore` that is not in `taken`, never a split or transfer. */
function purchase(
  rows: TransactionRow[],
  payee: string,
  taken: Set<string>,
): TransactionRow {
  const found = rows
    .filter(
      (r) =>
        r.payeeName === payee &&
        !r.isSplit &&
        !r.isTransfer &&
        Number(r.amount) < 0 &&
        r.transactionDate <= today() &&
        !taken.has(r.id),
    )
    .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate))[0];
  if (!found) throw new Error(`The demo register has no ${payee} purchase.`);
  return found;
}

/** Start tracking `row` and add the statuses after the first, unless it already tracks something. */
async function ensureDelivery(
  api: ApiClient,
  row: TransactionRow,
  trackingNumber: string | null,
  carrier: string | null,
  steps: [string, string][],
): Promise<void> {
  const existing = await api.get<DeliveryRow[]>("/deliveries?state=all");
  if (existing.some((d) => d.transactionId === row.id)) return;
  const [first, ...rest] = steps;
  await api.post("/deliveries", {
    transactionId: row.id,
    status: first[0],
    occurredAt: first[1],
    // A store pickup has neither; the fields are left out of the request.
    ...(trackingNumber ? { trackingNumber } : {}),
    ...(carrier ? { carrier } : {}),
  });
  const created = (await api.get<DeliveryRow[]>("/deliveries?state=all")).find(
    (d) => d.transactionId === row.id,
  );
  if (!created) throw new Error("The delivery was not created.");
  for (const [status, occurredAt] of rest)
    await api.post(`/deliveries/${created.id}/events`, { status, occurredAt });
}

async function seedDeliveries(p: Page): Promise<Seeded> {
  const api = apiFor(p);
  const rows = await loadTransactions(api);
  const existing = await api.get<DeliveryRow[]>("/deliveries?state=all");
  const taken = new Set(existing.map((d) => d.transactionId));
  // A purchase this file tracked on an earlier run is found again by its
  // tracking number, so a second run adds nothing; otherwise the newest
  // purchase from `payee` that tracks nothing yet.
  const pick = (payee: string, trackingNumber: string): TransactionRow => {
    const earlier = existing.find((d) => d.trackingNumber === trackingNumber);
    const row = earlier
      ? rows.find((r) => r.id === earlier.transactionId)
      : purchase(rows, payee, taken);
    if (!row) throw new Error(`The ${payee} purchase tracked earlier is gone.`);
    taken.add(row.id);
    return row;
  };
  const outForDelivery = pick("Amazon.ca", "TBA339104778201");
  const inTransit = pick("Best Buy", "1Z999AA10123456784");
  const delivered = pick("IKEA", "7001234567890123");
  // The pickup has no tracking number to find it by: it is the earlier
  // delivery without one on a Shoppers Drug Mart purchase.
  const pickupPayee = "Shoppers Drug Mart";
  const earlierPickup = existing.find(
    (d) =>
      d.trackingNumber === null &&
      rows.find((r) => r.id === d.transactionId)?.payeeName === pickupPayee,
  );
  const waiting = earlierPickup
    ? rows.find((r) => r.id === earlierPickup.transactionId)
    : purchase(rows, pickupPayee, taken);
  if (!waiting) throw new Error("The pickup purchase tracked earlier is gone.");

  await ensureDelivery(api, outForDelivery, "TBA339104778201", "Amazon", [
    ["order_received", ago(4, 14)],
    ["picked_up", ago(3, 9)],
    ["in_transit", ago(2, 16)],
    ["out_for_delivery", ago(0, 8)],
  ]);
  await ensureDelivery(api, inTransit, "1Z999AA10123456784", "UPS", [
    ["order_received", ago(3, 11)],
    ["ready_to_ship", ago(2, 9)],
    ["in_transit", ago(1, 13)],
  ]);
  await ensureDelivery(api, delivered, "7001234567890123", "Canada Post", [
    ["order_received", ago(9, 10)],
    ["in_transit", ago(6, 15)],
    ["out_for_delivery", ago(4, 8)],
    ["delivered", ago(4, 13)],
  ]);
  await ensureDelivery(api, waiting, null, null, [
    ["order_received", ago(2, 12)],
    ["ready_for_pickup", ago(1, 15)],
  ]);
  return { outForDelivery, inTransit };
}

test("deliveries-register", async () => {
  await page.goto(
    `/transactions?targetTransactionId=${seeded.outForDelivery.id}`,
  );
  await expect(page.getByRole("main").first()).toBeVisible({
    timeout: 90_000,
  });
  const badge = page.getByTestId("delivery-status-badge").first();
  await expect(badge).toBeVisible({
    timeout: 90_000,
  });
  await waitForReady(page);
  // The register opens scrolled to the purchase. Put the table's toolbar and
  // column headings under the header instead, as long as the pill still shows.
  await scrollUnderHeader(page, page.getByText(/Showing \d+ - \d+ of/).first());
  const box = await badge.boundingBox();
  const height = page.viewportSize()?.height ?? 1000;
  if (!box || box.y + box.height > height) await badge.scrollIntoViewIfNeeded();
  await docShot(page, "deliveries-register");
});

test("deliveries-stepper", async () => {
  await page.setViewportSize({ width: 1600, height: 1500 });
  // The package in transit, as the guide's caption says: its emails skipped
  // "With carrier", which the stepper draws as passed with no time.
  const amount = Math.abs(Number(seeded.inTransit.amount)).toFixed(2);
  await page.goto(`/transactions?targetTransactionId=${seeded.inTransit.id}`);
  const dialog = page.getByRole("dialog");
  const row = page
    .locator("tr", { hasText: "Best Buy" })
    .filter({ hasText: amount })
    .first();
  await expect(async () => {
    await row.getByText(amount).first().click();
    await expect(dialog).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 120_000 });
  const progress = dialog.getByTestId("delivery-progress");
  await expect(progress.getByTestId("delivery-stepper").first()).toBeVisible({
    timeout: 60_000,
  });
  await waitForReady(page);
  await docShot(page, "deliveries-stepper", dialog);
  // Nothing is saved: the picture is of the form as it opens.
  await page.keyboard.press("Escape");
});

test("deliveries-tab", async () => {
  await page.goto("/email-receipts?tab=deliveries");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByTestId("delivery-stat-tile").first()).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByTestId("delivery-package-card").first()).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByTestId("deliveries-time-chart")).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.locator(".animate-spin, .animate-pulse")).toHaveCount(0, {
    timeout: 90_000,
  });
  await waitForReady(page);
  await docShot(page, "deliveries-tab");
});
