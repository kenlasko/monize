import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import {
  createAccount,
  createCategory,
  createInvestmentAccountPair,
  createInvestmentTransaction,
  createSecurity,
  createTransaction,
} from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// Saved filters: kept with the account, so a browser that has never seen one
// still offers it, and each page keeps its own. The Investments registers'
// filters are driven here too, because the filter a person saves there is one
// of theirs.
const search = (page: Page) =>
  page.getByRole('combobox', { name: 'Search', exact: true });
const openSaved = async (page: Page) => {
  await page.getByRole('button', { name: 'Saved filters' }).click();
  return page.getByRole('dialog', { name: 'Saved filters' });
};
const saveAs = async (page: Page, name: string) => {
  const menu = await openSaved(page);
  await menu.getByRole('textbox', { name: 'Name' }).fill(name);
  await menu.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(menu).toHaveCount(0);
};

test.describe('Saved filters', () => {
  test('one is saved, put back in another browser, changed, renamed and deleted', async ({
    authedPage: page,
    api,
  }) => {
    const tag = uniqueId();
    const account = await createAccount(api);
    const groceries = await createCategory(api, { name: `Groceries ${tag}` });
    const rent = await createCategory(api, { name: `Rent ${tag}` });
    for (const [category, payeeName] of [
      [groceries, `Corner Shop ${tag}`],
      [rent, `Landlord ${tag}`],
    ] as const) {
      await createTransaction(api, {
        accountId: account.id,
        amount: -40,
        payeeName,
        categoryId: category.id,
      });
    }
    const register = page.locator('table tbody');
    const shop = register.locator('tr', { hasText: `Corner Shop ${tag}` });
    const landlord = register.locator('tr', { hasText: `Landlord ${tag}` });
    const chip = page.getByRole('button', { name: `Category: ${groceries.name}` });

    await page.goto('/transactions');
    await expect(landlord).toBeVisible();
    await search(page).pressSequentially(groceries.name);
    await page
      .getByRole('option', { name: new RegExp(`${groceries.name}.*Category`) })
      .click();
    await expect(landlord).toHaveCount(0);
    await saveAs(page, 'Food shop');

    // Nothing of it is in the browser: with its storage gone, it is still there.
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('transactions.')) localStorage.removeItem(key);
      }
    });
    await page.goto('/transactions');
    await expect(landlord).toBeVisible();
    let menu = await openSaved(page);
    const saved = menu.getByRole('button', { name: /^Food shop/ });
    await expect(saved).toContainText(`Category: ${groceries.name}`);
    await saved.click();
    await expect(chip).toBeVisible();
    await expect(landlord).toHaveCount(0);
    await expect(shop).toBeVisible();

    // Change what it filters by: updating it is a button of its own.
    await search(page).fill('Landlord');
    await expect(shop).toHaveCount(0);
    await page.getByRole('button', { name: 'Remove the Category filter' }).click();
    await expect(landlord).toBeVisible();
    menu = await openSaved(page);
    await menu.getByRole('button', { name: 'Update "Food shop"' }).click();
    await expect(menu).toHaveCount(0);

    menu = await openSaved(page);
    await expect(menu.getByRole('button', { name: /^Food shop/ })).toContainText('Landlord');
    await menu.getByRole('button', { name: 'Rename or delete Food shop' }).click();
    await menu.getByRole('textbox', { name: 'Name' }).fill('Home');
    await menu.getByRole('button', { name: 'Rename' }).click();
    await expect(menu.getByRole('button', { name: /^Home/ })).toBeVisible();

    // Each page keeps its own.
    await page.goto('/bills');
    menu = await openSaved(page);
    await expect(menu).toContainText('no saved filters');

    await page.goto('/transactions');
    menu = await openSaved(page);
    await menu.getByRole('button', { name: 'Rename or delete Home' }).click();
    await menu.getByRole('button', { name: 'Delete' }).click();
    await page
      .getByRole('dialog', { name: 'Delete Saved Filter' })
      .getByRole('button', { name: 'Delete' })
      .click();
    await expect(menu.getByRole('button', { name: /^Home/ })).toHaveCount(0);
    await page.reload();
    menu = await openSaved(page);
    await expect(menu).toContainText('no saved filters');
  });

  test('the panel saves the filters chosen in it', async ({ authedPage: page, api }) => {
    const account = await createAccount(api);
    const groceries = await createCategory(api, { name: `Groceries ${uniqueId()}` });
    // A second one: the only expense category would read "All expense categories".
    await createCategory(api, { name: `Rent ${uniqueId()}` });
    await createTransaction(api, { accountId: account.id, amount: -40, categoryId: groceries.id });

    await page.goto('/transactions');
    await page.getByRole('button', { name: /^Filters/ }).click();
    const panel = page.getByRole('region', { name: 'Filters' });
    const saveThese = panel.getByRole('button', { name: 'Save these filters' });
    await expect(panel.getByRole('button', { name: /^Category/ })).toBeVisible();
    await expect(saveThese).toHaveCount(0);

    await panel.getByRole('button', { name: /^Category/ }).click();
    await panel.getByRole('textbox', { name: 'Find a category' }).fill(groceries.name);
    await panel.getByRole('checkbox', { name: groceries.name }).check();
    await saveThese.click();
    await panel.getByRole('textbox', { name: 'Name', exact: true }).fill('Food shop');
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
    // Saved, so there is nothing left to save until a filter changes.
    await expect(panel.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0);
    await expect(saveThese).toHaveCount(0);

    await page.reload();
    const menu = await openSaved(page);
    await expect(menu.getByRole('button', { name: /^Food shop/ })).toContainText(
      `Category: ${groceries.name}`,
    );
  });

  test('the brokerage and cash registers filter by chips and save apart', async ({
    authedPage: page,
    api,
  }) => {
    const pair = await createInvestmentAccountPair(api, { name: `Invest ${uniqueId()}` });
    const held = await createSecurity(api, { name: `Held ${uniqueId()}` });
    const sold = await createSecurity(api, { name: `Sold ${uniqueId()}` });
    for (const security of [held, sold]) {
      await createInvestmentTransaction(api, {
        accountId: pair.brokerageAccount.id,
        fundingAccountId: pair.cashAccount.id,
        securityId: security.id,
        action: 'BUY',
        quantity: 10,
        price: 100,
      });
    }

    await page.goto('/investments');
    const row = (symbol: string) => page.locator('tbody tr', { hasText: `Buy${symbol}` })
      .or(page.locator('tbody tr', { hasText: 'Buy' }).filter({ hasText: symbol }));
    await expect(row(held.symbol).first()).toBeVisible({ timeout: 15000 });
    await expect(row(sold.symbol).first()).toBeVisible();

    await search(page).pressSequentially(held.symbol);
    await page.getByRole('option', { name: new RegExp(`${held.symbol}.*Symbol`) }).click();
    await expect(page.getByRole('button', { name: `Symbol: ${held.symbol}` })).toBeVisible();
    await expect(row(sold.symbol)).toHaveCount(0);
    await expect(row(held.symbol).first()).toBeVisible();
    await saveAs(page, 'One holding');

    // Remembered in this browser, as it was before the panel.
    await page.reload();
    await expect(page.getByRole('button', { name: `Symbol: ${held.symbol}` })).toBeVisible();

    // Off, then back on from the saved one, which carries no dates.
    await page.getByRole('button', { name: 'Remove the Symbol filter' }).click();
    await expect(row(sold.symbol).first()).toBeVisible();
    const trades = await openSaved(page);
    await trades.getByRole('button', { name: /^One holding/ }).click();
    await expect(row(sold.symbol)).toHaveCount(0);
    await expect(row(held.symbol).first()).toBeVisible();

    await page.getByRole('button', { name: 'Cash', exact: true }).or(page.getByRole('tab', { name: 'Cash' })).first().click();
    await page.getByRole('button', { name: /^Filters/ }).click();
    const panel = page.getByRole('region', { name: 'Filters' });
    await expect(panel.getByRole('button', { name: /^Payee/ })).toBeVisible();
    await expect(panel.getByRole('button', { name: /^Symbol/ })).toHaveCount(0);
    const menu = await openSaved(page);
    await expect(menu).toContainText('no saved filters');
  });
});
