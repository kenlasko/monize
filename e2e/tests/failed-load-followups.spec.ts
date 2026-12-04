import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import {
  createAccount,
  createInvestmentAccountPair,
  createSecurity,
} from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// Issue #2365 item 13: a request that fails is said to have failed; it is never
// drawn as "no spending", "no interest" or an empty chart. Each test seeds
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

const FAILED = /Failed to load report data/;

test.describe('Failed load follow-ups', () => {
  for (const leg of [
    {
      name: 'spending',
      suffix: '/transactions/grouped-totals',
      heading: 'Spending This Cycle',
      empty: 'No spending recorded this cycle',
    },
    {
      name: 'interest',
      suffix: '/interest-paid',
      heading: 'Interest & Fees',
      empty: 'No interest or fees charged this year',
    },
    {
      name: 'balance history',
      suffix: '/accounts/daily-balances',
      heading: 'Balance History',
      empty: 'No balance history yet',
    },
  ]) {
    test(`a credit card says its ${leg.name} failed to load, not that there is none`, async ({
      authedPage: page,
      api,
    }, testInfo) => {
      const card = await createAccount(api, {
        name: `E2E Card ${uniqueId()}`,
        accountType: 'CREDIT_CARD',
        openingBalance: -250,
      });
      const failing = await failGet(page, leg.suffix);

      await page.goto(`/accounts/${card.id}`);

      const main = page.getByRole('main');
      const section = main.locator('section').filter({
        has: page.getByRole('heading', { name: leg.heading }),
      });
      await expect(section.getByText(FAILED)).toBeVisible();
      await expect(main.getByText(leg.empty)).toHaveCount(0);
      await page.screenshot({
        path: testInfo.outputPath('credit-card-failed.png'),
        fullPage: true,
      });

      failing.recover();
      await section.getByRole('button', { name: 'Try Again' }).click();
      await expect(main.getByText(FAILED)).toHaveCount(0);
    });
  }

  test('a security page says its price history failed, not that there is none', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const security = await createSecurity(api, {
      name: `E2E Security ${uniqueId()}`,
    });
    const prices = await failGet(page, `/securities/${security.id}/prices`);

    await page.goto(`/securities/${security.id}`);

    const main = page.getByRole('main');
    await expect(main.getByText(FAILED).first()).toBeVisible();
    await expect(main.getByText('Not enough price history')).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('security-prices-failed.png'),
      fullPage: true,
    });

    prices.recover();
    await main.getByRole('button', { name: 'Try Again' }).first().click();
    await expect(main.getByText(FAILED)).toHaveCount(0);
  });

  test('an investment register says its first read failed, not that it has no transactions', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const pair = await createInvestmentAccountPair(api, {
      name: `E2E Brokerage ${uniqueId()}`,
    });
    const register = await failGet(page, '/investment-transactions');

    await page.goto(`/accounts/${pair.brokerageAccount.id}`);

    const main = page.getByRole('main');
    await expect(main.getByText(FAILED).first()).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('investment-register-failed.png'),
      fullPage: true,
    });

    // The register and the Investment Income panel both read this endpoint,
    // and how many of them asked while it was failing depends on render
    // timing, so retry each failed panel until none is left.
    register.recover();
    const tryAgain = main.getByRole('button', { name: 'Try Again' });
    await expect(async () => {
      if ((await tryAgain.count()) > 0) await tryAgain.first().click();
      await expect(main.getByText(FAILED)).toHaveCount(0, { timeout: 2000 });
    }).toPass({ timeout: 20000 });
  });
});
