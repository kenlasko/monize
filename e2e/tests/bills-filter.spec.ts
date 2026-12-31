import { test, expect } from '../fixtures';
import { createAccount, createPayee } from '../helpers/factories';
import { ApiClient, uniqueId } from '../helpers/api';

// E2E coverage for the Bills & Deposits filters, driven through the UI. Each
// test gets a fresh user (see fixtures), so data is seeded per-test and needs
// no cleanup. What each filter matches is covered by the unit tests
// (bills-filters.test.ts, BillsFilterControls.test.tsx).

function seedSchedule(
  api: ApiClient,
  data: { accountId: string; name: string; amount?: number; payeeId?: string },
): Promise<{ id: string }> {
  return api.post('/scheduled-transactions', {
    accountId: data.accountId,
    name: data.name,
    payeeId: data.payeeId,
    amount: data.amount ?? -100,
    currencyCode: 'USD',
    frequency: 'MONTHLY',
    nextDueDate: new Date().toISOString().slice(0, 10),
  });
}

test.describe('Bills & Deposits filtering', () => {
  test('searches by name, and Clear all and Undo take it off and put it back', async ({
    authedPage: page,
    api,
  }) => {
    const account = await createAccount(api);
    const alpha = `Alpha Rent ${uniqueId()}`;
    const bravo = `Bravo Net ${uniqueId()}`;
    await seedSchedule(api, { accountId: account.id, name: alpha });
    await seedSchedule(api, { accountId: account.id, name: bravo });

    await page.goto('/bills');
    const row = (name: string) => page.locator('tr', { hasText: name });
    await expect(row(alpha)).toBeVisible();
    await expect(row(bravo)).toBeVisible();

    await page.getByRole('combobox', { name: 'Search', exact: true }).fill('Alpha Rent');
    await expect(row(bravo)).toHaveCount(0);
    await expect(row(alpha)).toBeVisible();

    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(row(bravo)).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(row(bravo)).toHaveCount(0);
  });

  test('an account type narrows the list, and is saved as an account filter for every picker', async ({
    authedPage: page,
    api,
  }) => {
    const chequing = await createAccount(api);
    const card = await createAccount(api, { accountType: 'CREDIT_CARD' });
    const rent = `Rent ${uniqueId()}`;
    const phone = `Phone ${uniqueId()}`;
    await seedSchedule(api, { accountId: chequing.id, name: rent });
    await seedSchedule(api, { accountId: card.id, name: phone });

    await page.goto('/bills');
    const row = (name: string) => page.locator('tr', { hasText: name });
    await expect(row(rent)).toBeVisible();

    await page.getByRole('button', { name: /^Filters/ }).click();
    const panel = page.getByRole('region', { name: 'Filters' });
    await panel.getByRole('button', { name: /^Accounts/ }).click();
    await panel.getByRole('button', { name: /^Account type/ }).click();
    await panel
      .getByRole('group', { name: 'Account type' })
      .getByRole('button', { name: 'Credit Card' })
      .click();
    await expect(row(rent)).toHaveCount(0);
    await expect(row(phone)).toBeVisible();

    // The one save button asks which: the page's filters, or the accounts for everywhere.
    await panel.getByRole('button', { name: 'Save these filters' }).click();
    await panel.getByRole('button', { name: 'Accounts only' }).click();
    await panel.getByRole('textbox', { name: 'Name' }).fill('My cards');
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(panel.getByText('Saved as My cards')).toBeVisible();

    await page.reload();
    await expect(page.getByRole('list', { name: '1 filter applied' })).toContainText('Credit Card');
    await expect(row(rent)).toHaveCount(0);

    await page.goto('/reports/spending-by-category');
    await page.getByRole('button', { name: 'Filter by account' }).click();
    await expect(page.getByRole('button', { name: /^My cards/ })).toBeVisible();
  });

  test('the panel and a typed filter narrow the list, and the filters outlive a reload', async ({
    authedPage: page,
    api,
  }) => {
    const account = await createAccount(api);
    const payee = await createPayee(api, { name: `Hydro ${uniqueId()}` });
    const power = `Power ${uniqueId()}`;
    const rent = `Rent ${uniqueId()}`;
    const pay = `Pay ${uniqueId()}`;
    await seedSchedule(api, { accountId: account.id, name: power, payeeId: payee.id });
    await seedSchedule(api, { accountId: account.id, name: rent });
    await seedSchedule(api, { accountId: account.id, name: pay, amount: 2000 });

    await page.goto('/bills');
    const row = (name: string) => page.locator('tr', { hasText: name });
    await expect(row(pay)).toBeVisible();

    await page.getByRole('button', { name: /^Filters/ }).click();
    const panel = page.getByRole('region', { name: 'Filters' });
    await panel.getByRole('button', { name: /^Schedule type/ }).click();
    await panel.getByRole('button', { name: /^Bills/ }).click();
    await expect(row(pay)).toHaveCount(0);
    await expect(row(rent)).toBeVisible();

    await page.getByRole('combobox', { name: 'Search', exact: true }).pressSequentially('Hydro');
    await page.getByRole('option', { name: new RegExp(`${payee.name}.*Payee`) }).click();
    await expect(row(rent)).toHaveCount(0);
    await expect(row(power)).toBeVisible();

    await page.reload();
    const chips = page.getByRole('list', { name: '2 filters applied' });
    await expect(chips).toContainText(payee.name);
    await expect(row(power)).toBeVisible();
    await expect(row(rent)).toHaveCount(0);

    await page.getByRole('button', { name: 'Remove the Payee filter' }).click();
    await expect(row(rent)).toBeVisible();
    await expect(row(pay)).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(row(rent)).toHaveCount(0);

    // A dead end names the filter to drop, with what it would bring back.
    await page.getByRole('combobox', { name: 'Search', exact: true }).fill('nothing says this');
    await expect(page.getByText('No bills or deposits match')).toBeVisible();
    await page.getByRole('button', { name: 'Clear the search' }).click();
    await expect(row(power)).toBeVisible();
  });
});
