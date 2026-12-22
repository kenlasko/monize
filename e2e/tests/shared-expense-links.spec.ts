import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";
import {
  createApiClient,
  registerViaApi,
  type ApiClient,
} from "../helpers/api";
import { createAccount, createTransaction } from "../helpers/factories";
import { chooseIconSelectOption } from "../helpers/select";
import {
  createPaidExpense,
  createSharedGroup,
  joinSharedGroup,
  type SharedGroupFixture,
} from "../helpers/shared-expenses";
import { dismissNotificationPrompt } from "../readme/session";
import { VIDEO_VIEWPORT } from "../readme/settings";

// A shared expense link, followed through the browser from each side. A link is
// a private reference: it moves no balance and nobody else in the group sees it.

test.use({ viewport: VIDEO_VIEWPORT });

test.beforeEach(async ({ authedPage }) => {
  await dismissNotificationPrompt(authedPage);
});

const balanceOf = async (api: ApiClient, accountId: string) =>
  Number(
    (await api.get<{ currentBalance: string }>(`/accounts/${accountId}`))
      .currentBalance,
  );

const entriesOf = async (api: ApiClient, groupId: string) =>
  (await api.get<SharedGroupFixture>(`/shared-expenses/groups/${groupId}`))
    .entries;

const linksOf = async (api: ApiClient, groupId: string, entryId: string) =>
  (
    await api.get<{ items: { transactionId: string }[] }>(
      `/shared-expenses/groups/${groupId}/entries/${entryId}/transaction-links`,
    )
  ).items;

async function openEntry(
  page: Page,
  groupId: string,
  entryId: string,
  title: string,
) {
  await page.goto(`/shared-expenses/${groupId}?entry=${entryId}`);
  const detail = page.getByRole("dialog", { name: title, exact: true });
  const linked = detail.getByRole("region", { name: "Linked Transactions" });
  await expect(linked).toBeVisible();
  return { detail, linked };
}

const createCard = (api: ApiClient) =>
  createAccount(api, {
    name: "Everyday card",
    currencyCode: "USD",
    openingBalance: 1000,
  });

test("links an existing transaction from the expense, opens it and unlinks it", async ({
  authedPage: page,
  api,
}) => {
  const group = await createSharedGroup(api, "Dinner with friends");
  const entry = await createPaidExpense(api, group, "Friday dinner", {
    Robert: "300",
  });
  const card = await createCard(api);
  const payment = await createTransaction(api, {
    accountId: card.id,
    amount: -300,
    payeeName: "Harbour restaurant",
  });
  expect(await balanceOf(api, card.id)).toBe(700);

  const { linked } = await openEntry(page, group.id, entry.id, "Friday dinner");
  await linked
    .getByRole("button", { name: "Link a Transaction", exact: true })
    .click();
  const picker = page.getByRole("dialog", { name: "Link a Transaction" });
  await picker
    .getByRole("button", { name: /^Link Harbour restaurant,/ })
    .click();
  await expect(picker).toHaveCount(0);
  await expect(linked.getByText("Everyday card")).toBeVisible();
  expect(await linksOf(api, group.id, entry.id)).toEqual([
    expect.objectContaining({ transactionId: payment.id }),
  ]);
  expect(await balanceOf(api, card.id)).toBe(700);

  await linked
    .getByRole("button", { name: "Open Harbour restaurant", exact: true })
    .click();
  await expect(page).toHaveURL(/\/transactions/);
  await expect(
    page.getByRole("row").filter({ hasText: "Harbour restaurant" }),
  ).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/shared-expenses/${group.id}`));
  await expect(
    page.getByRole("img", { name: "1 linked transaction" }),
  ).toBeVisible();

  const again = await openEntry(page, group.id, entry.id, "Friday dinner");
  await again.linked
    .getByRole("button", { name: "Unlink Harbour restaurant", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .filter({ hasText: "Unlink Transaction" })
    .getByRole("button", { name: "Unlink", exact: true })
    .click();
  await expect(
    again.linked.getByText("No linked transactions yet."),
  ).toBeVisible();

  const reloaded = await openEntry(page, group.id, entry.id, "Friday dinner");
  await expect(
    reloaded.linked.getByText("No linked transactions yet."),
  ).toBeVisible();
  // Both records survive, and linking and unlinking moved nothing.
  expect(await entriesOf(api, group.id)).toHaveLength(1);
  await api.get(`/transactions/${payment.id}`);
  expect(await balanceOf(api, card.id)).toBe(700);
});

test("creates a shared expense from a saved transaction and follows its badge", async ({
  authedPage: page,
  api,
}) => {
  const group = await createSharedGroup(api, "Dinner with friends");
  const card = await createCard(api);
  const payment = await createTransaction(api, {
    accountId: card.id,
    amount: -120,
    payeeName: "Corner market",
  });

  await page.goto(`/transactions?targetTransactionId=${payment.id}`);
  const row = page.getByRole("row").filter({ hasText: "Corner market" });
  await row.getByText("$120.00").first().click();
  const form = page.getByRole("dialog", { name: "Edit Transaction" });
  await form
    .getByRole("region", { name: "Shared Expense" })
    .getByRole("link", { name: "Create A Shared Expense" })
    .click();

  const main = page.getByRole("main");
  await main.getByLabel("Group", { exact: true }).selectOption(group.id);
  await main.getByRole("button", { name: "Continue", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Add Expense" });
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toHaveCount(0);

  await page.goto("/transactions");
  await page
    .getByRole("link", { name: "Shared expense: Corner market", exact: true })
    .click();
  const linked = page
    .getByRole("dialog", { name: "Corner market", exact: true })
    .getByRole("region", { name: "Linked Transactions" });
  await expect(linked.getByText("Everyday card")).toBeVisible();
  expect(await entriesOf(api, group.id)).toHaveLength(1);
  expect(await balanceOf(api, card.id)).toBe(880);
});

test("links a saved transaction to an expense from its form and unlinks it", async ({
  authedPage: page,
  api,
}) => {
  const group = await createSharedGroup(api, "Dinner with friends");
  const entry = await createPaidExpense(api, group, "Friday dinner", {
    Robert: "300",
  });
  const card = await createCard(api);
  const payment = await createTransaction(api, {
    accountId: card.id,
    amount: -300,
    payeeName: "Harbour restaurant",
  });

  const openSection = async () => {
    await page.goto(`/transactions?targetTransactionId=${payment.id}`);
    await page
      .getByRole("row")
      .filter({ hasText: "Harbour restaurant" })
      .getByText("$300.00")
      .first()
      .click();
    return page
      .getByRole("dialog", { name: "Edit Transaction" })
      .getByRole("region", { name: "Shared Expense" });
  };

  const section = await openSection();
  await section
    .getByRole("button", { name: "Link to an Expense", exact: true })
    .click();
  const picker = page.getByRole("dialog", { name: "Link to an Expense" });
  await picker.getByRole("button", { name: /^Link Friday dinner,/ }).click();
  await expect(picker).toHaveCount(0);
  await expect(section.getByText("Friday dinner")).toBeVisible();
  expect(await linksOf(api, group.id, entry.id)).toEqual([
    expect.objectContaining({ transactionId: payment.id }),
  ]);
  expect(await balanceOf(api, card.id)).toBe(700);

  const reopened = await openSection();
  await reopened.getByRole("button", { name: "Unlink", exact: true }).click();
  await page
    .getByRole("dialog")
    .filter({ hasText: "Unlink Transaction" })
    .getByRole("button", { name: "Unlink", exact: true })
    .click();
  await expect(
    reopened.getByRole("button", { name: "Link to an Expense", exact: true }),
  ).toBeVisible();
  expect(await linksOf(api, group.id, entry.id)).toEqual([]);
  // Both records survive, and linking and unlinking moved nothing.
  expect(await entriesOf(api, group.id)).toHaveLength(1);
  await api.get(`/transactions/${payment.id}`);
  expect(await balanceOf(api, card.id)).toBe(700);
});

test("creates a transaction from an expense the reader paid part of", async ({
  authedPage: page,
  api,
}) => {
  const group = await createSharedGroup(api, "Dinner with friends");
  const entry = await createPaidExpense(api, group, "Lodge dinner", {
    Robert: "120",
    Anna: "180",
  });
  const card = await createCard(api);

  const { linked } = await openEntry(page, group.id, entry.id, "Lodge dinner");
  await linked
    .getByRole("button", { name: "Create a Transaction", exact: true })
    .click();
  const form = page.getByRole("dialog", { name: "New Transaction" });
  // The reader's own part, never the 300.00 total.
  await expect(form.getByLabel("Amount", { exact: true })).toHaveValue(
    "-120.00",
  );
  await chooseIconSelectOption(form.getByLabel("Account", { exact: true }), {
    label: /Everyday card/,
  });
  await form
    .getByRole("button", { name: "Create Transaction", exact: true })
    .click();
  await expect(form).toHaveCount(0);
  await expect(linked.getByText("Everyday card")).toBeVisible();
  expect(await linksOf(api, group.id, entry.id)).toHaveLength(1);
  expect(await balanceOf(api, card.id)).toBe(880);
});

test("shows another member of the group no sign of a link", async ({
  authedPage: page,
  api,
  browser,
}) => {
  const group = await createSharedGroup(api, "Dinner with friends");
  const entry = await createPaidExpense(api, group, "Lodge dinner", {
    Robert: "180",
    Anna: "120",
  });
  const card = await createCard(api);
  const payment = await createTransaction(api, {
    accountId: card.id,
    amount: -180,
    payeeName: "Harbour restaurant",
  });
  await api.post(
    `/shared-expenses/groups/${group.id}/entries/${entry.id}/transaction-links`,
    { transactionId: payment.id },
  );

  const context = await browser.newContext({ viewport: VIDEO_VIEWPORT });
  try {
    const memberPage = await context.newPage();
    await memberPage.addInitScript(() => {
      window.localStorage.setItem(
        "auth-storage",
        JSON.stringify({ state: { isAuthenticated: true }, version: 0 }),
      );
    });
    await registerViaApi(context.request);
    const member = createApiClient(context.request);
    await joinSharedGroup(api, member, group.id, "Anna");
    await dismissNotificationPrompt(memberPage);

    // The owner sees the mark; the positive control for the absences below.
    await page.goto(`/shared-expenses/${group.id}`);
    await expect(
      page.getByRole("img", { name: "1 linked transaction" }),
    ).toBeVisible();

    const theirs = await openEntry(
      memberPage,
      group.id,
      entry.id,
      "Lodge dinner",
    );
    await expect(
      theirs.linked.getByText("You paid $120.00 in this entry."),
    ).toBeVisible();
    await expect(
      theirs.linked.getByText("No linked transactions yet."),
    ).toBeVisible();
    await expect(theirs.detail.getByText("Harbour restaurant")).toHaveCount(0);
    await expect(theirs.detail.getByText("Everyday card")).toHaveCount(0);

    await memberPage.goto(`/shared-expenses/${group.id}`);
    await expect(
      memberPage.getByRole("row", { name: /Lodge dinner/ }),
    ).toBeVisible();
    await expect(
      memberPage.getByRole("img", { name: /linked transaction/ }),
    ).toHaveCount(0);
    await memberPage.getByRole("tab", { name: "Activity" }).click();
    const activity = memberPage.getByRole("tabpanel");
    await expect(activity.getByText("Lodge dinner").first()).toBeVisible();
    await expect(activity.getByText(/link/i)).toHaveCount(0);

    expect(await linksOf(member, group.id, entry.id)).toEqual([]);
  } finally {
    await context.close();
  }
});
