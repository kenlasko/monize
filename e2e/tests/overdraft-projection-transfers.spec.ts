import { test, expect } from '../fixtures';
import type { ApiClient } from '../helpers/api';
import { uniqueId } from '../helpers/api';
import { createAccount, createScheduledTransaction } from '../helpers/factories';

// Dashboard Upcoming Bills projects each account's balance over the coming
// occurrences. A scheduled transfer must credit its destination, or a bill the
// transfer covers is flagged as an overdraft (issue #2365).
const WARNING = 'This transaction will cause the account balance to go below zero';

function ymd(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function seed(api: ApiClient, transferAmount: number) {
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
  await api.post('/scheduled-transactions', {
    accountId: savings.id,
    name: transferName,
    amount: -transferAmount,
    currencyCode: 'USD',
    frequency: 'MONTHLY',
    nextDueDate: ymd(1),
    isTransfer: true,
    transferAccountId: chequing.id,
  });
  const rent = await createScheduledTransaction(api, {
    accountId: chequing.id,
    name: `Rent ${uniqueId()}`,
    amount: -500,
    nextDueDate: ymd(2),
  });
  return { rentName: rent.name, transferName };
}

test.describe('Dashboard overdraft projection with transfers', () => {
  test('a transfer into the account covers the later bill', async ({ authedPage: page, api }, testInfo) => {
    const { rentName, transferName } = await seed(api, 1000);

    await page.goto('/dashboard');
    await expect(page.getByText(rentName)).toBeVisible();
    await expect(page.getByText(transferName)).toBeVisible();
    await expect(page.getByRole('img', { name: WARNING })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('transfer-covers-rent.png'), fullPage: true });
  });

  test('a transfer too small to cover the bill still warns', async ({ authedPage: page, api }, testInfo) => {
    const { rentName } = await seed(api, 50);

    await page.goto('/dashboard');
    await expect(page.getByText(rentName)).toBeVisible();
    await expect(page.getByRole('img', { name: WARNING })).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('transfer-too-small.png'), fullPage: true });
  });
});
