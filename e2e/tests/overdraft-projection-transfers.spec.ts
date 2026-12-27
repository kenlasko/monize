import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import type { ApiClient } from '../helpers/api';
import { uniqueId } from '../helpers/api';
import { createAccount, createScheduledTransaction, createTransaction } from '../helpers/factories';

// Dashboard Upcoming Bills projects each account's balance over the coming
// occurrences. A scheduled transfer must credit its destination, or a bill the
// transfer covers is flagged as an overdraft (issue #2365).

// The sentence under a row: "Would take <account> to <balance> on <day>".
const OVERDRAFT = 'upcoming-bill-overdraft';

function ymd(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface SeedOptions {
  transferAmount: number;
  transferDays?: number;
  transferReminder?: number;
  rentDays?: number;
  rentReminder?: number;
  transferFrequency?: string;
}

async function seed(api: ApiClient, opts: SeedOptions) {
  const { transferAmount, transferDays = 1, transferReminder, rentDays = 2, rentReminder, transferFrequency } = opts;
  const chequing = await createAccount(api, {
    name: `Chequing ${uniqueId()}`,
    accountType: 'CHEQUING',
    openingBalance: 100,
  });
  const savings = await createAccount(api, {
    name: `Savings ${uniqueId()}`,
    accountType: 'SAVINGS',
    openingBalance: 5000,
  });
  const transferName = `Top up ${uniqueId()}`;
  await createScheduledTransaction(api, {
    accountId: savings.id,
    name: transferName,
    amount: -transferAmount,
    nextDueDate: ymd(transferDays),
    reminderDaysBefore: transferReminder,
    isTransfer: true,
    transferAccountId: chequing.id,
    ...(transferFrequency && { frequency: transferFrequency }),
  });
  const rent = await createScheduledTransaction(api, {
    accountId: chequing.id,
    name: `Rent ${uniqueId()}`,
    amount: -500,
    nextDueDate: ymd(rentDays),
    reminderDaysBefore: rentReminder,
  });
  return { rentName: rent.name, transferName, chequingId: chequing.id, chequingName: chequing.name };
}

// The Upcoming Bills card: the innermost block holding both its heading and the
// named row. The hero's next-up card and the Folio/Pebble strip can show the
// same name outside it.
function widget(page: Page, rowName: string) {
  return page
    .locator('div')
    .filter({ has: page.getByRole('heading', { name: 'Upcoming Bills & Deposits' }) })
    .filter({ hasText: rowName })
    .last();
}

test.describe('Dashboard overdraft projection with transfers', () => {
  test('a transfer into the account covers the later bill', async ({ authedPage: page, api }, testInfo) => {
    const { rentName, transferName } = await seed(api, { transferAmount: 1000 });

    await page.goto('/dashboard');
    const card = widget(page, rentName);
    await expect(card.getByText(rentName)).toBeVisible();
    await expect(card.getByText(transferName)).toBeVisible();
    await expect(card.getByTestId(OVERDRAFT)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('transfer-covers-rent.png'), fullPage: true });
  });

  test('a transfer too small to cover the bill still warns', async ({ authedPage: page, api }, testInfo) => {
    const { rentName, chequingName } = await seed(api, { transferAmount: 50 });

    await page.goto('/dashboard');
    const card = widget(page, rentName);
    await expect(card.getByText(rentName)).toBeVisible();
    // 100 + 50 - 500, on the account the rent is paid from.
    await expect(card.getByTestId(OVERDRAFT)).toHaveText(
      new RegExp(`^Would take ${chequingName} to -\\$350\\.00 on `),
    );
    await page.screenshot({ path: testInfo.outputPath('transfer-too-small.png'), fullPage: true });
  });

  // Gaps are wide (transfer in 5 days, rent in 9) so a runner/browser day
  // boundary moves neither across its reminder window nor past the other.
  test('a transfer outside its own reminder window still covers a listed bill', async ({ authedPage: page, api }, testInfo) => {
    const { rentName, transferName } = await seed(api, {
      transferAmount: 1000,
      transferDays: 5,
      transferReminder: 3,
      rentDays: 9,
      rentReminder: 10,
    });

    await page.goto('/dashboard');
    const card = widget(page, rentName);
    await expect(card.getByText(rentName)).toBeVisible();
    // The list still shows only what is inside its window.
    await expect(card.getByText(transferName)).toHaveCount(0);
    await expect(card.getByTestId(OVERDRAFT)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('transfer-outside-window.png'), fullPage: true });
  });

  // "Due soon" is the default scope: a bill that overdraws its account is on it
  // before its reminder window opens.
  test('a bill that overdraws its account is listed before its reminder window', async ({ authedPage: page, api }, testInfo) => {
    const { rentName, transferName } = await seed(api, {
      transferAmount: 50,
      transferDays: 5,
      transferReminder: 1,
      rentDays: 9,
      rentReminder: 1,
    });

    await page.goto('/dashboard');
    const card = widget(page, rentName);
    await expect(card.getByText(rentName)).toBeVisible();
    await expect(card.getByTestId(OVERDRAFT)).toHaveCount(1);
    await expect(card.getByText(transferName)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('overdraft-before-reminder.png'), fullPage: true });
  });

  // The warning names a day, so a payment already entered for later counts from
  // its own date: the one before the rent is in the balance, the one in two months is not.
  // The accounts request sums both and the transactions request dates them; the
  // card trusts neither unless they agree.
  test('payments already entered for later days count on their own dates', async ({ authedPage: page, api }, testInfo) => {
    const { rentName, chequingId, chequingName } = await seed(api, { transferAmount: 1000, rentDays: 9, rentReminder: 10 });
    await createTransaction(api, { accountId: chequingId, amount: -650, transactionDate: ymd(3) });
    await createTransaction(api, { accountId: chequingId, amount: -3000, transactionDate: ymd(60) });

    await page.goto('/dashboard');
    const card = widget(page, rentName);
    await expect(card.getByText(rentName)).toBeVisible();
    // 100 + 1000 - 650 - 500; with the later payment it would be -$3,050.00.
    await expect(card.getByTestId(OVERDRAFT)).toHaveText(
      new RegExp(`^Would take ${chequingName} to -\\$50\\.00 on `),
    );
    await expect(card.getByRole('alert')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('future-payments-dated.png'), fullPage: true });
  });

  // The projection expands every occurrence up to the last listed date: a
  // weekly transfer lands twice before a bill 12 days ahead.
  test('a weekly transfer credits every occurrence before the listed bill', async ({ authedPage: page, api }, testInfo) => {
    const { rentName } = await seed(api, {
      transferAmount: 300,
      transferDays: 2,
      transferReminder: 3,
      transferFrequency: 'WEEKLY',
      rentDays: 12,
      rentReminder: 14,
    });

    await page.goto('/dashboard');
    const card = widget(page, rentName);
    await expect(card.getByText(rentName)).toBeVisible();
    // 100 + 300 (day 2) + 300 (day 9) covers 500; the first credit alone does not.
    await expect(card.getByTestId(OVERDRAFT)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('weekly-transfer-covers-rent.png'), fullPage: true });
  });

  test('a weekly bill debits every occurrence before the listed bill', async ({ authedPage: page, api }, testInfo) => {
    const chequing = await createAccount(api, {
      name: `Chequing ${uniqueId()}`,
      accountType: 'CHEQUING',
      openingBalance: 100,
    });
    const weekly = await createScheduledTransaction(api, {
      accountId: chequing.id,
      name: `Gym ${uniqueId()}`,
      amount: -60,
      nextDueDate: ymd(2),
      frequency: 'WEEKLY',
    });
    const rent = await createScheduledTransaction(api, {
      accountId: chequing.id,
      name: `Rent ${uniqueId()}`,
      amount: -10,
      nextDueDate: ymd(12),
      reminderDaysBefore: 14,
    });

    await page.goto('/dashboard');
    const card = widget(page, rent.name);
    await expect(card.getByText(weekly.name)).toBeVisible();
    // 100 - 60 (day 2) - 60 (day 9) is below zero before the bill on day 12.
    await expect(card.getByTestId(OVERDRAFT)).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('weekly-bill-overdraws.png'), fullPage: true });
  });
});
