import {
  test,
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  apiFor,
  dismissNotificationPrompt,
  open,
  waitForReady,
} from "../readme/session";
import { DESKTOP_CONTEXT, DESKTOP_VIEWPORT } from "../readme/settings";
import { loginUser } from "../helpers/auth";
import { csrfToken, rawApiRequest } from "../helpers/api";
import { E2E_DEFAULT_PASSWORD } from "../helpers/credentials";
import { generateTotp } from "../helpers/totp";
import {
  cardOf,
  docShot,
  openAdminSession,
  openDocsSession,
  theme,
} from "./capture";

// website/docs/settings-and-security.md. The demo user's settings are
// photographed as they are; dialogs are opened, photographed and cancelled.
// Two-factor authentication is never touched on the demo user or the admin:
// its pictures use a documentation user of their own (SECURITY_USER), whose
// 2FA the admin resets before each run so the run can enable it again.

const SECURITY_USER = {
  email: "alex.morgan@monize.example",
  firstName: "Alex",
  lastName: "Morgan",
  password: E2E_DEFAULT_PASSWORD,
};

interface AdminUserRow {
  id: string;
  email: string | null;
}

/** The documentation user's id, creating the account first if it does not exist yet. */
async function ensureUser(
  admin: Page,
  user: typeof SECURITY_USER,
): Promise<string> {
  const api = apiFor(admin);
  const users = await api.get<AdminUserRow[]>("/admin/users");
  const existing = users.find((u) => u.email === user.email);
  if (existing) return existing.id;
  const created = await api.post<{ user?: AdminUserRow; id?: string }>(
    "/admin/users",
    {
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      password: user.password,
      role: "user",
    },
  );
  const id = created.user?.id ?? created.id;
  if (!id) throw new Error("The admin API did not return the new user");
  return id;
}

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  context = await openDocsSession(browser);
  page = await context.newPage();
});

test.afterAll(async () => {
  await context.close();
});

/** The settings card under the level-2 heading `name`, scrolled into view. */
async function settingsCard(name: string): Promise<Locator> {
  await open(page, "/settings");
  // A card taller than the viewport is captured in pieces; the sticky app
  // header would otherwise be drawn across it.
  await page.addStyleTag({
    content: "header { position: static !important; }",
  });
  const heading = page.getByRole("heading", { name, level: 2, exact: true });
  await expect(heading).toBeVisible();
  const card = cardOf(heading);
  await card.scrollIntoViewIfNeeded();
  await waitForReady(page);
  return card;
}

test("settings-overview", async () => {
  await open(page, "/settings");
  await expect(
    page.getByRole("heading", { name: "Profile", level: 2 }),
  ).toBeVisible();
  await docShot(page, "settings-overview");
});

test("settings-profile", async () => {
  await docShot(page, "settings-profile", await settingsCard("Profile"));
});

test("settings-preferences", async () => {
  await docShot(
    page,
    "settings-preferences",
    await settingsCard("Preferences"),
  );
});

test("settings-notifications", async () => {
  await docShot(
    page,
    "settings-notifications",
    await settingsCard("Notifications"),
  );
});

test("settings-security", async () => {
  await docShot(page, "settings-security", await settingsCard("Security"));
});

test("settings-api-access", async () => {
  await docShot(page, "settings-api-access", await settingsCard("API Access"));
});

/**
 * Connected Apps lists OAuth grants, which only a real consent flow creates;
 * the list is drawn from a fixture so the picture shows what a row holds.
 */
test("settings-connected-apps", async () => {
  await page.route(/\/api\/v1\/oauth-connections$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    await route.fulfill({
      json: [
        {
          id: "docs-grant-claude",
          clientId: "docs-client-claude",
          clientName: "Claude",
          clientKnown: true,
          destinations: ["https://claude.ai"],
          scopes: ["read", "write"],
          grantedAt: new Date(now - 3 * day).toISOString(),
          expiresAt: new Date(now + 11 * day).toISOString(),
          lastUsedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        },
      ],
    });
  });
  try {
    await docShot(
      page,
      "settings-connected-apps",
      await settingsCard("Connected Apps"),
    );
  } finally {
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("settings-api-token-dialog", async () => {
  const card = await settingsCard("API Access");
  await card.getByRole("button", { name: "Create Token" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Create API Token" }),
  ).toBeVisible();
  await dialog.getByLabel("Token Name").fill("Claude Desktop");
  await docShot(page, "settings-api-token-dialog", dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("settings-payee-lookup", async () => {
  await docShot(
    page,
    "settings-payee-lookup",
    await settingsCard("Payee Lookup"),
  );
});

interface AccountRow {
  id: string;
  name: string;
}

/** A statement PDF on the chequing account, beside the showcase seed's hotel receipt, unless one is there. */
async function seedAccountDocument(browser: Browser): Promise<void> {
  const accounts = await apiFor(page).get<AccountRow[]>("/accounts");
  const chequing =
    accounts.find((a) => /chequing/i.test(a.name)) ?? accounts[0];
  if (!chequing) throw new Error("The demo data has no account");
  const list = await page.request.get(
    `/api/v1/accounts/${chequing.id}/attachments`,
  );
  if (!list.ok())
    throw new Error(`Listing attachments failed (${list.status()})`);
  if (((await list.json()) as unknown[]).length > 0) return;

  const ctx = await browser.newContext();
  let pdf: Buffer;
  try {
    const p = await ctx.newPage();
    await p.setContent(
      '<!doctype html><html><body style="font-family: sans-serif; padding: 48px;"><h1>Account agreement</h1><p>Personal chequing account terms and fee schedule.</p></body></html>',
    );
    pdf = await p.pdf({ format: "A4" });
  } finally {
    await ctx.close();
  }
  const token = await csrfToken(page.request);
  const res = await page.request.post(
    `/api/v1/accounts/${chequing.id}/attachments`,
    {
      headers: token ? { "X-CSRF-Token": token } : {},
      multipart: {
        file: {
          name: "chequing-account-agreement.pdf",
          mimeType: "application/pdf",
          buffer: pdf,
        },
      },
    },
  );
  if (!res.ok())
    throw new Error(
      `Uploading the account document failed (${res.status()}): ${await res.text()}`,
    );
}

test("settings-documents", async ({ browser }) => {
  await seedAccountDocument(browser);
  await open(page, "/settings/documents");
  await expect(
    page.getByRole("heading", { name: "Documents", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "chequing-account-agreement.pdf" }),
  ).toBeVisible();
  await waitForReady(page);
  await docShot(page, "settings-documents");
});

test("payee-lookup-google-places", async () => {
  const card = await settingsCard("Payee Lookup");
  await card.getByRole("button", { name: "Set up" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("API key")).toBeVisible();
  await docShot(page, "payee-lookup-google-places", dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("settings-help", async () => {
  await docShot(page, "settings-help", await settingsCard("Help & Support"));
});

test("settings-support-backup", async () => {
  // Tall enough that the whole dialog shows without scrolling inside it.
  await page.setViewportSize({ width: 1600, height: 1800 });
  const card = await settingsCard("Help & Support");
  await card.getByRole("button", { name: /Create a support backup/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await waitForReady(page);
  await docShot(page, "settings-support-backup", dialog);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.setViewportSize(DESKTOP_VIEWPORT);
});

test("settings-about", async () => {
  const card = await settingsCard("About");
  await expect(card.getByText("Version", { exact: true })).toBeVisible();
  await docShot(page, "settings-about", card);
});

test("settings-danger-zone", async () => {
  await docShot(
    page,
    "settings-danger-zone",
    await settingsCard("Danger Zone"),
  );
});

test("settings-delete-data", async () => {
  // The confirmation opens inside the card; it is cancelled, never submitted.
  const card = await settingsCard("Danger Zone");
  await card.getByRole("button", { name: "Delete Data..." }).click();
  await expect(card.getByText("Optionally also delete:")).toBeVisible();
  await docShot(page, "settings-delete-data", card);
  await card.getByRole("button", { name: "Cancel" }).first().click();
  await expect(
    card.getByRole("button", { name: "Delete Data..." }),
  ).toBeVisible();
});

test("settings-guided-tours", async () => {
  await open(page, "/settings/tours");
  await expect(
    page.getByRole("heading", { name: "Guided tours", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start" }).first(),
  ).toBeVisible();
  await docShot(page, "settings-guided-tours");
});

test.describe("bank sync", () => {
  test("bank-sync-settings", async () => {
    await open(page, "/settings/bank-sync");
    await expect(
      page.getByRole("heading", { name: "Bank Sync", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "Enable Banking application",
        level: 2,
      }),
    ).toBeVisible();
    await docShot(page, "bank-sync-settings");
  });

  test("bank-sync-credentials-dialog", async () => {
    await open(page, "/settings/bank-sync");
    await page.getByRole("button", { name: "Set up credentials" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Application ID")).toBeVisible();
    await docShot(page, "bank-sync-credentials-dialog", dialog);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });

  test("bank-sync-simplefin", async () => {
    await open(page, "/settings/bank-sync");
    // The provider picker is a view filter; choosing one saves nothing.
    await page.getByLabel("Data provider").selectOption("simplefin");
    const card = cardOf(
      page.getByRole("button", { name: "Connect SimpleFIN" }),
    );
    await expect(card).toBeVisible();
    await waitForReady(page);
    await docShot(page, "bank-sync-simplefin", card);
  });

  // What an assistant proposed needs a linked bank, which the demo data has
  // none of, so the server's answers are fixtures.
  const BANK_ROW = {
    date: "2026-09-14",
    amount: "-84.3700",
    currencyCode: "CAD",
    payee: "LOBLAWS #1029 TORONTO",
    description: null,
    reference: "4471902",
  };
  const ENTRY = {
    transactionId: "0e6f3c0a-5d4e-4c5e-9a53-1f6f1c3b7a01",
    date: "2026-09-12",
    payee: "Loblaws",
    category: "Groceries",
    description: null,
    reference: null,
    status: "UNRECONCILED",
    isTransfer: false,
    isSplit: false,
    transferAccount: null,
  };

  test("bank-sync-assistant-proposal", async () => {
    const actionId = "7b0f3f8e-5f0e-4b0e-8a61-3d0a4f2e9c11";
    const reason = "Same shop and the same amount, two days apart.";
    const inbox = /\/api\/v1\/ai-review-requests(\?.*)?$/;
    await page.route(inbox, (route) =>
      route.request().method() !== "GET"
        ? route.fallback()
        : route.fulfill({
            json: [
              {
                id: actionId,
                kind: "bank_sync_match",
                status: "proposed",
                instruction: reason,
                instructionKey: null,
                transactionId: ENTRY.transactionId,
                ruleId: null,
                ruleName: null,
                emailReceipt: null,
                parserDraft: null,
                trade: null,
                bankMatch: {
                  decision: "merge",
                  bank: BANK_ROW,
                  assistantSource: "mcp",
                  assistantName: "Claude Desktop",
                  reason,
                },
                createdAt: "2026-09-15T14:05:00.000Z",
                expiresAt: "2026-10-15T14:05:00.000Z",
                transaction: {
                  id: ENTRY.transactionId,
                  date: ENTRY.date,
                  amount: -84.37,
                  currencyCode: "CAD",
                  payeeName: ENTRY.payee,
                  description: null,
                  accountId: "5a9e2a4b-8f43-4c1f-9d53-6b7c1e0d2f21",
                  accountName: "Chequing",
                  categoryName: ENTRY.category,
                  isSplit: false,
                },
                proposal: {
                  action: {
                    actionId,
                    type: "decide_bank_row",
                    preview: {
                      accountName: "Chequing",
                      bankRow: {
                        decision: "merge",
                        bank: BANK_ROW,
                        entry: ENTRY,
                        movesDate: true,
                        assistantSource: "mcp",
                        assistantName: "Claude Desktop",
                      },
                    },
                    descriptor: {
                      type: "decide_bank_row",
                      actionId,
                      decision: "merge",
                    },
                    signature: "documentation-only",
                    expiresAt: 4_000_000_000_000,
                  },
                },
              },
            ],
          }),
    );
    await open(page, "/ai-reviews?kind=bank_sync_match");
    await expect(page.getByText(reason).first()).toBeVisible();
    await waitForReady(page);
    await docShot(page, "bank-sync-assistant-proposal");
    await page.unroute(inbox);
  });

  test("bank-sync-decision-log", async () => {
    const log = /\/api\/v1\/bank-sync\/decisions$/;
    const before = { date: ENTRY.date, reference: null, status: ENTRY.status };
    const entry = {
      id: "c1f5a0f2-2f6c-4a5e-8d11-7e0b9a3c4d01",
      decision: "merge",
      decidedAt: "2026-09-15T14:20:00.000Z",
      assistantSource: "mcp",
      assistantName: "Claude Desktop",
      accountId: "5a9e2a4b-8f43-4c1f-9d53-6b7c1e0d2f21",
      accountName: "Chequing",
      transactionId: ENTRY.transactionId,
      bank: BANK_ROW,
      before,
      after: {
        date: BANK_ROW.date,
        reference: BANK_ROW.reference,
        status: "CLEARED",
      },
      undoneAt: null,
    };
    await page.route(log, (route) =>
      route.fulfill({
        json: [
          entry,
          {
            ...entry,
            id: "c1f5a0f2-2f6c-4a5e-8d11-7e0b9a3c4d02",
            decision: "keep",
            bank: {
              ...BANK_ROW,
              date: "2026-09-11",
              amount: "-16.9900",
              payee: "NETFLIX.COM",
              reference: null,
            },
            after: before,
            undoneAt: "2026-09-15T14:32:00.000Z",
          },
        ],
      }),
    );
    await open(page, "/settings/bank-sync");
    const card = cardOf(
      page.getByRole("heading", { name: "Decisions an assistant proposed" }),
    );
    await expect(card.getByText(/NETFLIX/).first()).toBeVisible();
    await waitForReady(page);
    await docShot(page, "bank-sync-decision-log", card);
    await page.unroute(log);
  });

  // The account, its review and the last download also need a linked bank. The
  // bank side is a fixture over the demo user's own chequing account, and the
  // bank, payees and amounts are made up.
  const BANK_ACCOUNT_ID = "9a1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d";

  const ownEntry = (
    id: string,
    date: string,
    amount: string,
    payee: string,
    category: string,
  ) => ({
    id,
    transactionDate: date,
    amount,
    payeeName: payee,
    categoryName: category,
    description: null,
    referenceNumber: null,
    status: "UNRECONCILED",
    isTransfer: false,
    isSplit: false,
    transferAccountName: null,
  });

  const bankRow = (
    key: string,
    date: string,
    amount: string,
    payee: string,
    extra: Record<string, unknown> = {},
  ) => ({
    outcome: "new",
    needsDecision: true,
    externalKey: key,
    refusalReason: null,
    transactionDate: date,
    amount,
    currencyCode: "CAD",
    payeeText: payee,
    description: null,
    referenceNumber: null,
    payeeName: payee,
    categoryName: null,
    tagNames: [],
    payee: null,
    rules: [],
    operationTag: null,
    ruleInput: null,
    existingTransaction: null,
    duplicateActions: [],
    balanceEffects: { import: amount },
    ...extra,
  });

  /** Answers the bank sync reads with a linked bank that has two rows waiting. */
  async function linkedBank(): Promise<() => Promise<void>> {
    const accounts = await apiFor(page).get<
      { id: string; name: string; currentBalance: number | string }[]
    >("/accounts");
    const account =
      accounts.find((a) => /chequing/i.test(a.name)) ?? accounts[0];
    const balance = Number(account.currentBalance);
    const base = `/api/v1/bank-sync`;
    const answers: [RegExp, unknown][] = [
      [
        new RegExp(`${base}/status(\\?.*)?$`),
        {
          encryptionAvailable: true,
          providers: ["enable_banking", "simplefin"],
          credentials: {
            provider: "enable_banking",
            applicationId: "b7e1c9a4-demo-application",
            privateKeySet: true,
          },
          redirectUrl: "https://monize.example/settings/bank-sync/callback",
        },
      ],
      [
        new RegExp(`${base}/connections$`),
        [
          {
            id: "2b7f0d51-6c7e-4d7a-9a0b-1c2d3e4f5a6b",
            provider: "enable_banking",
            institutionName: "Maple Trust Bank",
            institutionCountry: "FI",
            status: "active",
            validUntil: "2027-03-01T00:00:00.000Z",
            autoSync: true,
            notifySuccess: "when_imported",
            tagOperationType: true,
            lastError: null,
            createdAt: "2026-09-01T09:00:00.000Z",
            profile: { id: "default", version: 1, notes: [] },
            accounts: [
              {
                id: BANK_ACCOUNT_ID,
                connectionId: "2b7f0d51-6c7e-4d7a-9a0b-1c2d3e4f5a6b",
                displayName: "Everyday Account",
                identifierMasked: "**** 4471",
                accountIdentifier: null,
                cashAccountType: "CACC",
                currencyCode: "CAD",
                accountId: account.id,
                syncFromDate: "2026-09-01",
                lastSyncedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
                lastSyncStatus: "succeeded",
                lastSyncError: null,
                lastImportedCount: 6,
                lastSkippedCount: 12,
                lastRefusedCount: 0,
                bankBalance: (balance - 126.62).toFixed(4),
                bankBalanceCurrency: "CAD",
                bankBalanceDate: "2026-09-15",
                needsPreview: false,
                needsReview: true,
                waitingRowCount: 2,
              },
            ],
          },
        ],
      ],
      [
        new RegExp(`${base}/accounts/${BANK_ACCOUNT_ID}/preview$`),
        {
          bankAccountId: BANK_ACCOUNT_ID,
          currencyCode: "CAD",
          rows: [
            bankRow(
              "ref:1|2026-09-14|-84.3700:0",
              "2026-09-14",
              "-84.3700",
              "LOBLAWS #1029 TORONTO",
              {
                outcome: "possible_duplicate",
                existingTransaction: ownEntry(
                  ENTRY.transactionId,
                  ENTRY.date,
                  "-84.3700",
                  "Loblaws",
                  "Groceries",
                ),
                duplicateActions: ["import", "merge", "keep", "replace"],
                balanceEffects: {
                  import: "-84.3700",
                  merge: "0.0000",
                  replace: "0.0000",
                },
              },
            ),
            bankRow(
              "ref:2|2026-09-13|-42.2500:0",
              "2026-09-13",
              "-42.2500",
              "BLUE DOOR CAFE",
            ),
          ],
          labels: { categories: {}, payees: {}, tags: {} },
          summary: {
            new: 1,
            possibleDuplicate: 1,
            duplicate: 0,
            excluded: 0,
            refused: 0,
            refusedByReason: {},
            pending: 0,
            beforeCutoff: 0,
          },
          monizeBalance: balance.toFixed(4),
          balanceAfter: (balance - 42.25).toFixed(4),
          bankBalance: {
            amount: (balance - 126.62).toFixed(4),
            currencyCode: "CAD",
            referenceDate: "2026-09-15",
          },
          difference: "-84.3700",
          planFingerprint: "documentation-only",
          download: null,
          waitingAbsent: { notListed: 0, later: 0 },
        },
      ],
      [
        new RegExp(`${base}/accounts/${BANK_ACCOUNT_ID}/register-entries$`),
        {
          currencyCode: "CAD",
          items: [
            ownEntry(
              "5f0d2c1b-7a8e-4b9c-9d0e-1a2b3c4d5e6f",
              "2026-09-12",
              "-40.0000",
              "Blue Door Cafe",
              "Dining Out",
            ),
            ownEntry(
              "6a1e3d2c-8b9f-4c0d-8e1f-2b3c4d5e6f70",
              "2026-09-08",
              "-48.5000",
              "Corner Bakery",
              "Groceries",
            ),
          ].map((entry) => ({
            ...entry,
            version: "documentation-only",
            actions: ["merge", "keep"],
            mergeMovesDate: true,
            mergeBalanceEffect: "0.0000",
          })),
          nextOffset: null,
          window: { dateFrom: "2026-08-30", dateTo: "2026-09-27" },
        },
      ],
      [
        new RegExp(
          `${base}/accounts/${BANK_ACCOUNT_ID}/downloaded-transactions$`,
        ),
        {
          bankAccountId: BANK_ACCOUNT_ID,
          currencyCode: "CAD",
          missing: null,
          download: {
            fetchedAt: "2026-09-15T10:00:00.000Z",
            dateFrom: "2026-09-08",
            dateTo: "2026-09-15",
            pending: 1,
            rows: [
              ["waiting", "2026-09-14", "-84.3700", "LOBLAWS #1029 TORONTO"],
              ["waiting", "2026-09-13", "-42.2500", "BLUE DOOR CAFE"],
              ["imported", "2026-09-12", "-61.1000", "PETRO-CANADA 8821"],
              ["merged", "2026-09-11", "-16.9900", "NETFLIX.COM"],
              ["kept", "2026-09-10", "-120.0000", "HYDRO ONE"],
              ["excluded", "2026-09-09", "-5.0000", "CARD FEE REVERSAL"],
              ["imported", "2026-09-08", "2450.0000", "ACME PAYROLL"],
            ].map(([outcome, date, amount, payee], index) => ({
              outcome,
              exceptionKey: outcome === "excluded" ? `ref:${index}` : null,
              transactionDeleted: false,
              refusalReason: null,
              transactionDate: date,
              amount,
              currencyCode: "CAD",
              payeeText: payee,
              description: null,
              referenceNumber: null,
            })),
          },
        },
      ],
    ];
    for (const [url, json] of answers) {
      await page.route(url, (route) => route.fulfill({ json }));
    }
    return async () => {
      for (const [url] of answers) await page.unroute(url);
    };
  }

  /** The Bank Sync page with the linked bank's account on it. */
  async function openLinkedBank(): Promise<Locator> {
    await open(page, "/settings/bank-sync");
    const review = page.getByRole("button", { name: "Review", exact: true });
    await expect(review).toBeVisible();
    await waitForReady(page);
    return review;
  }

  test("bank-sync-needs-review", async () => {
    const restore = await linkedBank();
    const review = await openLinkedBank();
    await docShot(page, "bank-sync-needs-review", cardOf(review));
    await restore();
  });

  test("bank-sync-review", async () => {
    const restore = await linkedBank();
    await (await openLinkedBank()).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/BLUE DOOR/).first()).toBeVisible();
    await waitForReady(page);
    await docShot(page, "bank-sync-review", dialog);
    await restore();
  });

  test("bank-sync-find-match", async () => {
    const restore = await linkedBank();
    await (await openLinkedBank()).click();
    await page
      .getByRole("button", { name: "Find a match for BLUE DOOR CAFE" })
      .click();
    const dialog = page.getByRole("dialog").last();
    await expect(dialog.getByText("Corner Bakery")).toBeVisible();
    await waitForReady(page);
    await docShot(page, "bank-sync-find-match", dialog);
    await restore();
  });

  test("bank-sync-downloaded", async () => {
    const restore = await linkedBank();
    await openLinkedBank();
    await page
      .getByRole("button", { name: "Downloaded transactions" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/NETFLIX/).first()).toBeVisible();
    await waitForReady(page);
    await docShot(page, "bank-sync-downloaded", dialog);
    await restore();
  });
});

test.describe("two-factor authentication", () => {
  test.describe.configure({ mode: "serial", timeout: 300_000 });

  let security: BrowserContext;
  let secPage: Page;
  let secret = "";

  /** A fresh context for the documentation user, with nothing remembered. */
  async function freshContext(browser: Browser): Promise<BrowserContext> {
    return browser.newContext({ ...DESKTOP_CONTEXT, colorScheme: theme() });
  }

  test.beforeAll(async ({ browser }) => {
    // The admin creates the user once, and switches its 2FA off before each
    // run so the run can set it up again (400: it had none).
    const admin = await openAdminSession(browser);
    const adminPage = await admin.newPage();
    await adminPage.goto("/dashboard");
    const id = await ensureUser(adminPage, SECURITY_USER);
    const reset = await rawApiRequest(
      adminPage.request,
      "POST",
      `/admin/users/${id}/reset-2fa`,
    );
    expect([200, 201, 204, 400]).toContain(reset.status());
    await admin.close();

    security = await freshContext(browser);
    secPage = await security.newPage();
    await loginUser(secPage, SECURITY_USER.email, SECURITY_USER.password);
    await dismissNotificationPrompt(secPage);
    await apiFor(secPage).patch("/users/preferences", { theme: "system" });
  });

  test.afterAll(async () => {
    await security.close();
  });

  test("2fa-setup", async () => {
    await open(secPage, "/settings");
    const card = cardOf(
      secPage.getByRole("heading", { name: "Security", level: 2 }),
    );
    await card.getByRole("button", { name: "Enable 2FA" }).click();
    const dialog = secPage.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Confirm your password" }),
    ).toBeVisible();
    // Its label is tied by id to the Security section's own "Current Password"
    // field, so the dialog's field has no accessible name of its own.
    await dialog
      .locator('input[autocomplete="current-password"]')
      .fill(SECURITY_USER.password);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(
      dialog.getByRole("img", { name: "2FA QR Code" }),
    ).toBeVisible();
    await docShot(secPage, "2fa-setup", dialog);

    await dialog
      .getByRole("button", { name: "Can't scan? Enter key manually" })
      .click();
    secret = (
      await dialog
        .getByText("Manual entry key:")
        .locator("xpath=following-sibling::p[1]")
        .innerText()
    ).trim();
    expect(secret).toMatch(/^[A-Z2-7]+=*$/);
  });

  test("2fa-backup-codes", async () => {
    const dialog = secPage.getByRole("dialog");
    // A code typed in the last seconds of its 30-second window can expire in flight.
    await expect
      .poll(() => (Date.now() / 1000) % 30 < 20, { timeout: 15_000 })
      .toBe(true);
    await dialog
      .getByLabel("Enter the 6-digit code from your app")
      .fill(generateTotp(secret));
    await dialog.getByRole("button", { name: "Verify and Enable" }).click();
    await expect(
      dialog.getByRole("heading", { name: "Save Your Backup Codes" }),
    ).toBeVisible();
    await expect(
      secPage.locator('div[role="status"][aria-live="polite"]'),
    ).toHaveCount(0, {
      timeout: 15_000,
    });
    await docShot(secPage, "2fa-backup-codes", dialog);
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
  });

  test("2fa-login", async ({ browser }) => {
    // A new browser: signing in asks for the second factor, and "Don't ask
    // again" makes it a trusted device.
    await security.close();
    security = await freshContext(browser);
    secPage = await security.newPage();
    await secPage.goto("/login");
    await secPage.getByLabel(/email/i).fill(SECURITY_USER.email);
    await secPage.getByLabel(/password/i).fill(SECURITY_USER.password);
    await secPage.getByRole("button", { name: /sign in/i }).click();
    const code = secPage.getByLabel("Verification Code");
    await expect(code).toBeVisible();
    await secPage.getByRole("checkbox").check();
    // The sign-in screen has no <main>, so wait for its spinner instead.
    await expect(secPage.locator(".animate-spin")).toHaveCount(0);
    await docShot(secPage, "2fa-login");

    // The code from enabling 2FA is spent; wait for the next one.
    const first = generateTotp(secret);
    await expect
      .poll(() => generateTotp(secret), { timeout: 35_000 })
      .not.toBe(first);
    await expect
      .poll(() => (Date.now() / 1000) % 30 < 20, { timeout: 15_000 })
      .toBe(true);
    await code.fill(generateTotp(secret));
    await secPage.getByRole("button", { name: "Verify" }).click();
    await secPage.waitForURL(/\/dashboard/);
    await dismissNotificationPrompt(secPage);
  });

  test("settings-security-2fa", async () => {
    await open(secPage, "/settings");
    const heading = secPage.getByRole("heading", {
      name: "Security",
      level: 2,
    });
    await expect(
      secPage.getByRole("button", { name: "Disable 2FA" }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      secPage.getByRole("button", { name: "Revoke All" }),
    ).toBeVisible();
    const card = cardOf(heading);
    await card.scrollIntoViewIfNeeded();
    await docShot(secPage, "settings-security-2fa", card);
  });

  test("trusted-devices", async () => {
    const heading = secPage.getByRole("heading", { name: "Trusted Devices" });
    const section = heading.locator("xpath=ancestor::div[1]/..");
    await expect(
      section.getByRole("button", { name: "Revoke", exact: true }),
    ).toBeVisible();
    // The block has no padding of its own inside the card; give the crop some.
    await section.evaluate((el) => {
      el.style.padding = "24px";
      el.style.margin = "0 -24px";
    });
    await docShot(secPage, "trusted-devices", section);
  });
});

test.describe("admin", () => {
  let admin: BrowserContext;
  let adminPage: Page;

  test.beforeAll(async ({ browser }) => {
    admin = await openAdminSession(browser);
    adminPage = await admin.newPage();
    await adminPage.goto("/dashboard");
    await dismissNotificationPrompt(adminPage);
    await ensureUser(adminPage, SECURITY_USER);
  });

  test.afterAll(async () => {
    await admin.close();
  });

  test("admin-user-management", async () => {
    await open(adminPage, "/admin/users");
    await expect(
      adminPage.getByRole("heading", { name: "User Management", level: 1 }),
    ).toBeVisible();
    await expect(
      adminPage.getByRole("cell", { name: /Alex Morgan/ }),
    ).toBeVisible();
    await docShot(adminPage, "admin-user-management");
  });

  test("admin-add-user", async () => {
    await open(adminPage, "/admin/users");
    await adminPage.getByRole("button", { name: "+ New User" }).click();
    const dialog = adminPage.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Add User" }),
    ).toBeVisible();
    await docShot(adminPage, "admin-add-user", dialog);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });

  test("admin-notifications", async () => {
    await open(adminPage, "/admin/notifications");
    await expect(
      adminPage.getByRole("heading", { name: "Web Push identity", level: 2 }),
    ).toBeVisible();
    await docShot(adminPage, "admin-notifications");
  });
});
