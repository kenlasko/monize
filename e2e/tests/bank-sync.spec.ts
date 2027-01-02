import { randomInt } from 'crypto';
import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import type { ApiClient } from '../helpers/api';
import { createAccount, createTransaction } from '../helpers/factories';
import { daysAgo, StubBank, type StubRow } from '../helpers/simplefin';

// Bank sync against the stack's made-up SimpleFIN Bridge; no real bank is ever
// asked. Payees and amounts are invented.

const COFFEE: StubRow = { id: 'coffee', date: daysAgo(1), amount: '-50.00', description: 'CAFE EXAMPLE 0042' };
const BOOKS: StubRow = { id: 'books', date: daysAgo(1), amount: '-12.34', description: 'BOOKSHOP EXAMPLE' };

interface Rows {
  data: { amount: number | string }[];
}

/** The amounts in the account's register, sorted. */
async function registered(api: ApiClient, accountId: string): Promise<number[]> {
  const rows = await api.get<Rows>(`/transactions?accountIds=${accountId}&limit=100`);
  return rows.data.map((row) => Number(row.amount)).sort((a, b) => a - b);
}

/** The Bank Sync page on SimpleFIN. The provider picker is a view filter, so a reload needs it again. */
async function openBankSync(page: Page): Promise<void> {
  await page.goto('/settings/bank-sync');
  await page.getByLabel('Data provider').selectOption('simplefin');
  await expect(page.getByRole('button', { name: 'Sync now', exact: true })).toBeVisible();
}

const syncNow = (page: Page) => page.getByRole('button', { name: 'Sync now', exact: true });

/**
 * A linked bank whose first import is confirmed with nothing in it, and a
 * payment already entered by hand. The bank then books that payment and one
 * more, and "Sync now" imports the clear row and holds the other.
 */
async function holdOneRow(page: Page, api: ApiClient) {
  const account = await createAccount(api);
  await createTransaction(api, {
    accountId: account.id,
    amount: -50,
    payeeName: 'Cafe Example',
    transactionDate: daysAgo(3),
  });
  const bank = await StubBank.connect(page.request, api, account.id, []);

  await openBankSync(page);
  await syncNow(page).click();
  const preview = page.getByRole('dialog');
  await preview.getByRole('button', { name: 'Confirm: nothing new to import' }).click();
  await expect(preview).toBeHidden();

  await bank.holds([COFFEE, BOOKS]);
  await syncNow(page).click();
  await expect(page.getByText('Needs review: 1')).toBeVisible();
  return { account, bank };
}

test.describe('bank sync', () => {
  // The bank routes are limited per client address at rates RATE_LIMIT_MAX does
  // not raise (three SimpleFIN connects a minute), and the whole suite comes
  // from one address. The frontend passes on the address the request claims,
  // there being no proxy in front of it here, so each test claims its own.
  test.beforeEach(async ({ context }) => {
    await context.setExtraHTTPHeaders({
      'X-Forwarded-For': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
    });
  });

  test('imports the clear row, holds the other, and reviews it without a new request', async ({
    authedPage: page,
    api,
  }) => {
    const { account, bank } = await holdOneRow(page, api);

    await openBankSync(page);
    await expect(page.getByText('Needs review: 1')).toBeVisible();
    // The payment entered by hand and the bookshop; the cafe row waits.
    expect(await registered(api, account.id)).toEqual([-50, -12.34]);

    const remaining = await bank.requestsRemaining();
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    const review = page.getByRole('dialog');
    await expect(review.getByText('CAFE EXAMPLE 0042').first()).toBeVisible();
    await expect(review.getByText(/Showing what was downloaded from SimpleFIN/)).toBeVisible();
    expect(await bank.requestsRemaining()).toBe(remaining);
  });

  test('does not import a skipped row with the next sync', async ({ authedPage: page, api }) => {
    const account = await createAccount(api);
    const bank = await StubBank.connect(page.request, api, account.id, [COFFEE, BOOKS]);

    await openBankSync(page);
    await syncNow(page).click();
    const preview = page.getByRole('dialog');
    await preview.getByRole('checkbox', { name: 'Import CAFE EXAMPLE 0042' }).uncheck();
    await preview.getByRole('button', { name: 'Import 1 transaction' }).click();
    await expect(preview).toBeHidden();
    await expect(page.getByText('Needs review: 1')).toBeVisible();

    // The next sync downloads the skipped row again, and leaves it alone.
    const remaining = await bank.requestsRemaining();
    const synced = page.waitForResponse(
      (response) => response.url().endsWith(`/accounts/${bank.bankAccountId}/sync`) && response.ok(),
    );
    await syncNow(page).click();
    await synced;
    expect(await bank.requestsRemaining()).toBe(remaining - 1);

    await openBankSync(page);
    await expect(page.getByText('Needs review: 1')).toBeVisible();
    expect(await registered(api, account.id)).toEqual([-12.34]);
  });

  test('asks before closing a preview with unsaved choices', async ({ authedPage: page, api }) => {
    const account = await createAccount(api);
    await StubBank.connect(page.request, api, account.id, [COFFEE, BOOKS]);

    await openBankSync(page);
    await syncNow(page).click();
    const preview = page.getByRole('dialog').filter({ hasText: 'Preview import into' });
    const coffee = preview.getByRole('checkbox', { name: 'Import CAFE EXAMPLE 0042' });
    await coffee.uncheck();

    const question = page.getByRole('dialog').filter({ hasText: 'Unsaved Changes' });
    await preview.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(question).toBeHidden();
    await expect(coffee).not.toBeChecked();

    await page.keyboard.press('Escape');
    await question.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(preview).toBeHidden();
    expect(await registered(api, account.id)).toEqual([]);
  });

  // The notice itself is written only by the daily sync, which runs every five
  // minutes, so the bell is handed one. Its target is the one the server writes
  // for one account (docs/specs/bank-sync-notifications.md section 5); the
  // account, the held row and the review behind it are real.
  test('opens the review of the account a notification is about', async ({
    authedPage: page,
    api,
  }) => {
    const { bank } = await holdOneRow(page, api);
    await page.route(/\/api\/v1\/notifications(\?.*)?$/, (route) =>
      route.request().method() !== 'GET'
        ? route.fallback()
        : route.fulfill({
            json: [
              {
                id: '4c0e9a1b-2d3f-4a5b-8c6d-7e8f90a1b2c3',
                userId: '4c0e9a1b-2d3f-4a5b-8c6d-7e8f90a1b2c4',
                budgetId: null,
                budgetCategoryId: null,
                type: 'BANK_SYNC_DUPLICATES_HELD',
                severity: 'warning',
                category: 'BANK_SYNC',
                title: 'Possible duplicates to review',
                message: 'Possible duplicates to review',
                data: { institutionName: bank.name, held: 1, accounts: 1 },
                target: `/settings/bank-sync?review=${bank.bankAccountId}`,
                isRead: false,
                isEmailSent: false,
                periodStart: daysAgo(0),
                createdAt: new Date().toISOString(),
              },
            ],
          }),
    );

    await page.goto('/accounts');
    await page.getByTestId('notification-badge-button').click();
    await page.getByText(bank.name).first().click();

    await expect(page).toHaveURL(/\/settings\/bank-sync$/);
    const review = page.getByRole('dialog').filter({ hasText: 'Review transactions for' });
    await expect(review.getByText('CAFE EXAMPLE 0042').first()).toBeVisible();
  });
});
