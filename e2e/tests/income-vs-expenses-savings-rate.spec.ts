import { test, expect } from '../fixtures';
import {
  createAccount,
  createCategory,
  createCurrency,
  createTransaction,
} from '../helpers/factories';

// #2365: the Savings Rate is a ratio of two totals. While a currency has no
// rate into the reporting currency the totals are subtotals, and a rate over
// them (80% here; 60% once the rate exists) must not be shown as the real one.
test('withholds the Savings Rate while a currency has no rate and says why', async ({
  authedPage: page,
  api,
}, testInfo) => {
  await createCurrency(api, { code: 'ZQX', name: 'E2E No-rate Unit' });
  const usd = await createAccount(api, { name: 'E2E USD', currencyCode: 'USD' });
  const zqx = await createAccount(api, { name: 'E2E ZQX', currencyCode: 'ZQX' });
  const income = await createCategory(api, { name: 'E2E Pay', type: 'income' });
  const expense = await createCategory(api, { name: 'E2E Food', type: 'expense' });

  await createTransaction(api, { accountId: usd.id, amount: 100, categoryId: income.id });
  await createTransaction(api, { accountId: usd.id, amount: -20, categoryId: expense.id });
  await createTransaction(api, {
    accountId: zqx.id,
    amount: 40,
    currencyCode: 'ZQX',
    categoryId: income.id,
  });

  await page.goto('/reports/income-vs-expenses');
  await expect(page.getByText('Total Savings')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('savings-rate-card.png'), fullPage: true });

  // The known subtotals stay, marked as subtotals: income 100 of the 140 total.
  await expect(page.getByTestId('partial-total').first()).toBeVisible();
  await expect(page.getByText(/\$100(\.00)?$/).first()).toBeVisible();
  // The rate over the known parts (80%) is not shown; the reason marker is.
  await expect(page.getByText(/80(\.0)?%/)).toHaveCount(0);
  await expect(page.getByTestId('unknown-amount').first()).toBeVisible();

  await page.getByRole('button', { name: /table/i }).first().click();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Savings Rate' })).toBeVisible();
  await expect(page.getByText(/80(\.0)?%/)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('savings-rate-table.png'), fullPage: true });
});
