import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import {
  createAccount,
  createCategory,
  createPayee,
} from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// A request that fails is said to have failed; it is never drawn as $0 or as an
// empty list (issue #2365). Each test seeds through the API, makes one request
// fail with a 500 and checks the page names the failure and keeps the rest.

/**
 * Answers a GET to exactly this API path with a 500 until `recover()` is called,
 * so a test can prove "Try Again" works once the server is back.
 */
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

test.describe('Failed load states', () => {
  test('a line of credit with no limit says its balance history failed, not a $0 peak', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const account = await createAccount(api, {
      name: `E2E LOC ${uniqueId()}`,
      accountType: 'LINE_OF_CREDIT',
      openingBalance: -2500,
    });
    await failGet(page, '/accounts/daily-balances');

    await page.goto(`/accounts/${account.id}`);

    const main = page.getByRole('main');
    await expect(
      main.getByRole('alert').filter({ hasText: /balance history/i }),
    ).toBeVisible();
    await expect(main.getByText('Highest Balance')).toBeVisible();
    await expect(main.getByTestId('unknown-amount')).toBeVisible();
    // Whatever the currency, the card holds no figure at all.
    await expect(
      main.getByText('Highest Balance').locator('..'),
    ).not.toHaveText(/\d/);
    await expect(main.getByText('No balance history available.')).toHaveCount(
      0,
    );
    await page.screenshot({
      path: testInfo.outputPath('line-of-credit-history-failed.png'),
      fullPage: true,
    });
  });

  test('a category page says its scheduled bills failed, not that none exist', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const category = await createCategory(api, {
      name: `E2E Cat ${uniqueId()}`,
    });
    const scheduledApi = await failGet(page, '/scheduled-transactions');

    await page.goto(`/categories/${category.id}`);

    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: category.name }),
    ).toBeVisible();
    await expect(
      main.getByRole('alert').filter({ hasText: /scheduled bills/i }),
    ).toBeVisible();
    await expect(
      main.getByText('Nothing scheduled in this category'),
    ).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('category-scheduled-failed.png'),
      fullPage: true,
    });

    scheduledApi.recover();
    await main.getByRole('button', { name: 'Try Again' }).click();
    await expect(
      main.getByText('Nothing scheduled in this category'),
    ).toBeVisible();
    await expect(
      main.getByRole('alert').filter({ hasText: /scheduled bills/i }),
    ).toHaveCount(0);
  });

  test('the bills page says its load failed, not that there are no bills', async ({
    authedPage: page,
  }, testInfo) => {
    const scheduledApi = await failGet(page, '/scheduled-transactions');

    await page.goto('/bills');

    const main = page.getByRole('main');
    const alert = main
      .getByRole('alert')
      .filter({ hasText: 'Failed to load bills and deposits' });
    await expect(alert).toBeVisible();
    // No figure stands in for the ones that did not load.
    await expect(main.getByText('Active Bills')).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('bills-load-failed.png'),
      fullPage: true,
    });

    scheduledApi.recover();
    await alert.getByRole('button', { name: 'Try Again' }).click();
    await expect(main.getByText('Active Bills')).toBeVisible();
    await expect(alert).toHaveCount(0);
  });

  test('a payee page says its next bill failed to load', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const payee = await createPayee(api, { name: `E2E Payee ${uniqueId()}` });
    const scheduledApi = await failGet(page, '/scheduled-transactions');

    await page.goto(`/payees/${payee.id}`);

    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: payee.name })).toBeVisible();
    await expect(
      main.getByRole('alert').filter({ hasText: /next bill/i }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('payee-next-bill-failed.png'),
      fullPage: true,
    });

    scheduledApi.recover();
    await main.getByRole('button', { name: 'Try Again' }).click();
    await expect(
      main.getByRole('alert').filter({ hasText: /next bill/i }),
    ).toHaveCount(0);
  });

  test('a category page says its category list failed, not that nothing is scheduled', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const parent = await createCategory(api, {
      name: `E2E Parent ${uniqueId()}`,
    });
    await createCategory(api, {
      name: `E2E Child ${uniqueId()}`,
      parentId: parent.id,
    });
    const categoriesApi = await failGet(page, '/categories');

    await page.goto(`/categories/${parent.id}`);

    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: parent.name }),
    ).toBeVisible();
    await expect(
      main
        .getByRole('alert')
        .filter({ hasText: /scheduled bills of its subcategories/i }),
    ).toBeVisible();
    // The overview's subcategory breakdown says so too, not "no subcategories".
    await expect(
      main
        .getByRole('alert')
        .filter({ hasText: /category list, so the subcategories/i }),
    ).toBeVisible();
    await expect(
      main.getByText('This category has no subcategories'),
    ).toHaveCount(0);
    await expect(
      main.getByText('Nothing scheduled in this category'),
    ).toHaveCount(0);
    await expect(
      main.getByText(/Couldn't load the scheduled bills\./),
    ).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('category-list-failed.png'),
      fullPage: true,
    });

    await main.getByRole('tab', { name: /Subcategories/ }).click();
    await expect(
      main.getByText(/category list, so the subcategories/),
    ).toBeVisible();

    categoriesApi.recover();
    await main.getByRole('button', { name: 'Try Again' }).click();
    await expect(
      main.getByText(/category list, so the subcategories/),
    ).toHaveCount(0);
  });
});
