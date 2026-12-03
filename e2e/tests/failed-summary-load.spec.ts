import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { createInvestmentAccountPair } from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// Issue #2365 item 17: a failed portfolio summary request is said to have
// failed; it is never drawn as an account or a report with no data.

async function failSummary(page: Page) {
  let failing = true;
  await page.route(
    (url) => url.pathname.endsWith('/portfolio/summary'),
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

const FAILED = /Failed to load report data/;

test.describe('Failed portfolio summary load', () => {
  test('the account detail says its summary failed, then recovers on retry', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const pair = await createInvestmentAccountPair(api, {
      name: `E2E Brokerage ${uniqueId()}`,
    });
    const summary = await failSummary(page);

    await page.goto(`/accounts/${pair.brokerageAccount.id}`);

    const main = page.getByRole('main');
    await expect(main.getByText(FAILED).first()).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('investment-summary-failed.png'),
      fullPage: true,
    });

    summary.recover();
    await main.getByRole('button', { name: 'Try Again' }).first().click();
    await expect(main.getByText(FAILED)).toHaveCount(0);
  });

  test('the portfolio value report says it failed to load, then recovers on retry', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    await createInvestmentAccountPair(api, {
      name: `E2E Brokerage ${uniqueId()}`,
    });
    const summary = await failSummary(page);

    await page.goto('/reports/portfolio-value');

    const main = page.getByRole('main');
    await expect(main.getByText(FAILED).first()).toBeVisible();
    await expect(main.getByText(/No investment data/)).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('portfolio-value-failed.png'),
      fullPage: true,
    });

    summary.recover();
    await main.getByRole('button', { name: 'Try Again' }).first().click();
    await expect(main.getByText(FAILED)).toHaveCount(0);
  });
});
