import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { createAccount, createInvestmentAccountPair } from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// Second sweep of issue #2365 item 7: a request that fails is said to have
// failed; it is never drawn as an empty panel or a $0 figure. Each test seeds
// through the API, fails one GET with a 500, then recovers and retries.

async function failGet(page: Page, pathSuffix: string) {
  let failing = true;
  await page.route(
    (url) => url.pathname.endsWith(pathSuffix),
    (route) =>
      failing && route.request().method() === 'GET'
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"message":"boom"}',
          })
        : route.fallback(),
  );
  return {
    recover: () => {
      failing = false;
    },
  };
}

test.describe('Failed load sweep', () => {
  test('a chequing account says its monthly totals failed, not that it had no activity', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const account = await createAccount(api, {
      name: `E2E Chequing ${uniqueId()}`,
      openingBalance: 1000,
    });
    const monthly = await failGet(page, '/transactions/monthly-totals');

    await page.goto(`/accounts/${account.id}`);

    const main = page.getByRole('main');
    const cashFlow = main.locator('section').filter({
      has: page.getByRole('heading', { name: 'Cash Flow' }),
    });
    await expect(cashFlow.getByText(/Failed to load report data/)).toBeVisible();
    await expect(
      main.getByText('No activity in the last 12 months'),
    ).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('banking-monthly-failed.png'),
      fullPage: true,
    });

    monthly.recover();
    await cashFlow.getByRole('button', { name: 'Try Again' }).click();
    await expect(
      main.getByText('No activity in the last 12 months'),
    ).toBeVisible();
    await expect(cashFlow.getByText(/Failed to load report data/)).toHaveCount(
      0,
    );
  });

  test('an investment account says its realized gains failed, not a $0.00 year', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const pair = await createInvestmentAccountPair(api, {
      name: `E2E Brokerage ${uniqueId()}`,
    });
    const gains = await failGet(page, '/investment-transactions/realized-gains');

    await page.goto(`/accounts/${pair.brokerageAccount.id}`);

    const main = page.getByRole('main');
    const income = main.locator('section').filter({
      has: page.getByRole('heading', { name: 'Investment Income' }),
    });
    await expect(income.getByText(/Failed to load report data/)).toBeVisible();
    await expect(income).not.toContainText('$0.00');
    await page.screenshot({
      path: testInfo.outputPath('investment-income-failed.png'),
      fullPage: true,
    });

    gains.recover();
    await income.getByRole('button', { name: 'Try Again' }).click();
    await expect(income.getByText(/Failed to load report data/)).toHaveCount(0);
  });
});
