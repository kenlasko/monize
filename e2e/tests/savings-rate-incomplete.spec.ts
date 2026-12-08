import { test, expect } from '../fixtures';
import {
  addBudgetCategory,
  createAccount,
  createBudget,
  createCategory,
  createCurrency,
  createTransaction,
} from '../helpers/factories';

// #2365: the Savings Rate is a ratio of two totals. While a currency has no
// rate into the budget currency the month's figures are subtotals, and a rate
// over them (80% here; lower once the rate exists) must not be shown as real.
test('withholds the Savings Rate of a month with an unrated currency and says why', async ({
  authedPage: page,
  api,
}, testInfo) => {
  await createCurrency(api, { code: 'ZQX', name: 'E2E No-rate Unit' });
  const usd = await createAccount(api, { name: 'E2E USD', currencyCode: 'USD' });
  const zqx = await createAccount(api, { name: 'E2E ZQX', currencyCode: 'ZQX' });
  const income = await createCategory(api, { name: 'E2E Pay', type: 'income' });
  const food = await createCategory(api, { name: 'E2E Food', type: 'expense' });

  // No income line: income is read from the month's deposits, foreign ones too.
  const budget = await createBudget(api, { name: 'E2E Savings Budget' });
  await addBudgetCategory(api, budget.id, { categoryId: food.id, amount: 500 });
  await createTransaction(api, { accountId: usd.id, amount: 100, categoryId: income.id });
  await createTransaction(api, { accountId: usd.id, amount: -20, categoryId: food.id });
  await createTransaction(api, {
    accountId: zqx.id,
    amount: 40,
    currencyCode: 'ZQX',
    categoryId: income.id,
  });

  await page.goto('/reports/savings-rate');
  await expect(page.getByText('Total Saved', { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('savings-rate-cards.png'), fullPage: true });

  // 80% is the rate over the known parts: shown nowhere, replaced by the reason marker.
  await expect(page.getByText(/80(\.0)?%/)).toHaveCount(0);
  await expect(page.getByTestId('unknown-amount').first()).toBeVisible();
  // Total Saved adds up that month's subtotal, so it is marked as one.
  await expect(page.getByTestId('partial-total').first()).toBeVisible();
  // The chart tooltip of the withheld month gives the reason, not nothing.
  const chart = page.locator('.recharts-wrapper').first();
  // The hover is a viewport coordinate: bring the chart on screen first, since
  // a wrapping toolbar row (the FYTD preset) can push it below the fold.
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  await page.mouse.move(box!.x + box!.width - 25, box!.y + box!.height / 2);
  await expect(page.getByText(/Savings rate not available/).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('savings-rate-tooltip.png'), fullPage: true });
  await expect(page.getByRole('table')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('savings-rate-table.png'), fullPage: true });
});
