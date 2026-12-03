import { readFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from '../fixtures';
import { createAccount, createCategory, createCurrency, createTransaction } from '../helpers/factories';
import { randomCurrencyCode, type ApiClient } from '../helpers/api';

// Issue #2365 item 11: the screen of these four reports shows a partial-data
// notice when a currency has no exchange rate; the CSV file must say so too.
// A complete report's file carries no such note.
const REPORTS = [
  { slug: 'monthly-spending-trend', heading: 'Monthly Spending Trend' },
  { slug: 'year-over-year', heading: 'Year over Year' },
  { slug: 'recurring-expenses', heading: 'Recurring Expenses Tracker' },
  { slug: 'income-vs-expenses', heading: 'Income vs Expenses' },
];

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

// Three rows per payee: the recurring report needs three occurrences.
const seed = async (api: ApiClient, foreignCode?: string) => {
  const category = await createCategory(api, { name: 'Subscriptions' });
  const usd = await createAccount(api, { currencyCode: 'USD' });
  for (const ago of [5, 15, 25]) {
    await createTransaction(api, { accountId: usd.id, amount: -40, categoryId: category.id, payeeName: 'Streamly', transactionDate: day(ago) });
    await createTransaction(api, { accountId: usd.id, amount: 500, payeeName: 'Employer', transactionDate: day(ago) });
  }
  if (!foreignCode) return;
  const foreign = await createAccount(api, { currencyCode: foreignCode });
  for (const ago of [6, 16, 26]) {
    await createTransaction(api, { accountId: foreign.id, amount: -60, categoryId: category.id, payeeName: 'Abroad', transactionDate: day(ago), currencyCode: foreignCode });
  }
};

const exportCsv = async (page: Page, report: (typeof REPORTS)[number], name: string, testInfo: TestInfo) => {
  const loaded = page.waitForResponse((r) => r.url().includes('/built-in-reports/') && r.ok());
  await page.goto(`/reports/${report.slug}`);
  await loaded;
  await expect(page.getByRole('heading', { name: report.heading})).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export/i }).click();
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  return readFile(await (await download).path(), 'utf8');
};

test.describe('Report CSV exports under an incomplete valuation', () => {
  for (const report of REPORTS) {
    test(`${report.slug}: marks the file partial when a currency has no rate`, async ({ authedPage: page, api }, testInfo) => {
      const code = randomCurrencyCode();
      await createCurrency(api, { code });
      await seed(api, code);
      const csv = await exportCsv(page, report, `${report.slug}-partial`, testInfo);
      expect(csv).toContain(code);
      expect(csv).toMatch(/Some figures are partial/);
    });

    test(`${report.slug}: writes no partial note when every row converts`, async ({ authedPage: page, api }, testInfo) => {
      await seed(api);
      const csv = await exportCsv(page, report, `${report.slug}-complete`, testInfo);
      expect(csv.trim().split('\n').length).toBeGreaterThan(1);
      expect(csv).not.toMatch(/Some figures are partial/);
    });
  }
});
