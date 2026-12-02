import { readFile } from 'node:fs/promises';
import { test, expect } from '../fixtures';
import { createAccount, createCategory, createCurrency, createTransaction } from '../helpers/factories';
import { randomCurrencyCode } from '../helpers/api';

// Issue #2365: a Spending by Category CSV whose valuation is incomplete
// (a currency with no exchange rate) must say so; its shares are over the
// converted subtotal only. A complete report's file carries no such note.
test.describe('Spending by Category CSV export', () => {
  const exportCsv = async (page: import('@playwright/test').Page, name: string, testInfo: import('@playwright/test').TestInfo) => {
    await page.goto('/reports/spending-by-category');
    await expect(page.getByRole('heading', { name: 'Spending by Category' })).toBeVisible();
    await expect(page.getByText('Groceries').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export/i }).click();
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    return readFile(await (await download).path(), 'utf8');
  };

  test('marks the file partial when a currency has no rate', async ({ authedPage: page, api }, testInfo) => {
    const code = randomCurrencyCode();
    await createCurrency(api, { code });
    const category = await createCategory(api, { name: 'Groceries' });
    const usd = await createAccount(api, { currencyCode: 'USD' });
    const foreign = await createAccount(api, { currencyCode: code });
    await createTransaction(api, { accountId: usd.id, amount: -40, categoryId: category.id });
    await createTransaction(api, { accountId: foreign.id, amount: -60, categoryId: category.id, currencyCode: code });

    const csv = await exportCsv(page, 'spending-partial', testInfo);
    expect(csv).toContain('Groceries');
    expect(csv).toContain(code);
    expect(csv).toMatch(/Some figures are partial/);
  });

  test('writes no partial note when every row converts', async ({ authedPage: page, api }, testInfo) => {
    const category = await createCategory(api, { name: 'Groceries' });
    const usd = await createAccount(api, { currencyCode: 'USD' });
    await createTransaction(api, { accountId: usd.id, amount: -40, categoryId: category.id });

    const csv = await exportCsv(page, 'spending-complete', testInfo);
    expect(csv).toContain('Groceries');
    expect(csv).not.toMatch(/Some figures are partial/);
  });
});
