import { test, expect } from "../fixtures";
import {
  createAccount,
  createPayee,
  createTransaction,
} from "../helpers/factories";
import {
  createSharedExpense,
  createSharedGroup,
  type SharedGroupFixture,
} from "../helpers/shared-expenses";
import { dismissNotificationPrompt } from "../readme/session";
import { VIDEO_VIEWPORT } from "../readme/settings";

test.use({ viewport: VIDEO_VIEWPORT });

test("splits a saved payment with people and links another to the same expense", async ({
  authedPage: page,
  api,
}) => {
  const group = await createSharedGroup(api, "Dinner with friends");
  const bank = await createAccount(api, {
    name: "Everyday card",
    currencyCode: "USD",
    openingBalance: 1000,
  });
  const payee = await createPayee(api, { name: "Harbour restaurant" });
  await createTransaction(api, {
    accountId: bank.id,
    amount: -120,
    payeeId: payee.id,
    payeeName: payee.name,
    description: "Private memo",
  });
  const balance = async () =>
    Number(
      (await api.get<{ currentBalance: string }>(`/accounts/${bank.id}`))
        .currentBalance,
    );
  const entries = async () =>
    (await api.get<SharedGroupFixture>(`/shared-expenses/groups/${group.id}`))
      .entries;

  await dismissNotificationPrompt(page);
  await page.goto("/transactions");
  const row = page.getByRole("row").filter({ hasText: payee.name });
  await row.getByRole("button", { name: "Copy", exact: true }).click();
  await page
    .getByRole("button", { name: "Split With People", exact: true })
    .click();

  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "Split With People", exact: true }),
  ).toBeVisible();
  await main.getByLabel("Group", { exact: true }).selectOption(group.id);
  await main.getByRole("button", { name: "Continue", exact: true }).click();

  const editor = page.getByRole("dialog", { name: "Add Expense" });
  await expect(editor.getByLabel("Description", { exact: true })).toHaveValue(
    payee.name,
  );
  await expect(editor.getByLabel("Amount", { exact: true })).toHaveValue(
    "120.00",
  );
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(
    main.getByRole("button", { name: "Unlink", exact: true }),
  ).toBeVisible();
  expect(await entries()).toEqual([
    expect.objectContaining({ title: payee.name }),
  ]);
  expect(await balance()).toBe(880);

  // The register marks the row, and the mark opens the entry.
  await page.goto("/transactions");
  await page
    .getByRole("link", { name: `Shared expense: ${payee.name}`, exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("region", { name: "Linked Transactions" }),
  ).toContainText("Everyday card");

  // A second payment joins an entry that is already recorded.
  await createSharedExpense(api, group, "Weekend groceries");
  const second = await createTransaction(api, {
    accountId: bank.id,
    amount: -300,
    payeeName: "Corner market",
  });
  await page.goto(`/shared-expenses/from-transaction/${second.id}`);
  await main
    .getByRole("button", { name: "Link to an Expense", exact: true })
    .click();
  const picker = page.getByRole("dialog", { name: "Link to an Expense" });
  await picker.getByRole("button", { name: /^Link Weekend groceries,/ }).click();
  await expect(picker).toHaveCount(0);
  await page.reload();
  await expect(main.getByText("Weekend groceries")).toBeVisible();

  await main.getByRole("button", { name: "Unlink", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Unlink", exact: true })
    .click();
  await expect(
    main.getByRole("button", { name: "Link to an Expense", exact: true }),
  ).toBeVisible();
  // Unlinking keeps both records, and no link ever moved money.
  expect(await entries()).toHaveLength(2);
  expect(await balance()).toBe(580);
});
