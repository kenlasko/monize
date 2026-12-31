import { test, expect } from '../fixtures';
import {
  createAccount,
  createCategory,
  createPayee,
  createTransaction,
  createTransfer,
} from '../helpers/factories';
import { uniqueId } from '../helpers/api';
import type { ApiClient } from '../helpers/api';

// The Transactions filters: typing one into the search box, the chips, the side
// panel, and what Back, a reload and Undo do with them. The URL behaviour runs
// here because no unit suite has a real browser history.
async function seed(api: ApiClient) {
  const tag = uniqueId();
  const account = await createAccount(api, { name: `Everyday ${tag}` });
  const groceries = await createCategory(api, { name: `Groceries ${tag}` });
  // A second one: every expense category there is reads as "All expense categories".
  const rent = await createCategory(api, { name: `Rent ${tag}` });
  const payee = await createPayee(api, { name: `Corner Shop ${tag}` });
  await createTransaction(api, {
    accountId: account.id,
    amount: -42.5,
    payeeId: payee.id,
    payeeName: payee.name,
    categoryId: groceries.id,
  });
  await createTransaction(api, {
    accountId: account.id,
    amount: 42.5,
    payeeName: `Refund ${tag}`,
    categoryId: groceries.id,
  });
  await createTransaction(api, {
    accountId: account.id,
    amount: -900,
    payeeName: `Landlord ${tag}`,
    categoryId: rent.id,
  });
  return { tag, account, groceries, payee };
}

test.describe('Transaction filters', () => {
  test('a filter can be typed, and Back and Forward undo and redo it', async ({
    authedPage: page,
    api,
  }) => {
    const { tag, groceries } = await seed(api);
    await page.goto('/transactions');
    const register = page.locator('table tbody');
    const landlord = register.locator('tr', { hasText: `Landlord ${tag}` });
    await expect(landlord).toBeVisible();

    const search = page.getByRole('combobox', { name: 'Search', exact: true });
    await search.pressSequentially(`Groceries ${tag}`);
    await page.getByRole('option', { name: new RegExp(`Groceries ${tag}.*Category`) }).click();

    // The typed text became a chip, so the box is empty again.
    const chip = page.getByRole('button', { name: `Category: ${groceries.name}` });
    await expect(chip).toBeVisible();
    await expect(search).toHaveValue('');
    await expect(landlord).toHaveCount(0);
    await expect(register.locator('tr', { hasText: `Corner Shop ${tag}` })).toBeVisible();

    // The router adds the history entry after the rows have changed, and there is
    // nothing to go back over until it has.
    await expect(page).toHaveURL(/categoryIds=/);
    await page.goBack();
    await expect(chip).toHaveCount(0);
    await expect(landlord).toBeVisible();

    await page.goForward();
    await expect(chip).toBeVisible();
    await expect(landlord).toHaveCount(0);

    await page.reload();
    await expect(chip).toBeVisible();
    await expect(landlord).toHaveCount(0);
  });

  test('the panel narrows by an unsigned amount and by direction', async ({
    authedPage: page,
    api,
  }) => {
    const { tag } = await seed(api);
    await page.goto('/transactions');
    const register = page.locator('table tbody');
    const shop = register.locator('tr', { hasText: `Corner Shop ${tag}` });
    const refund = register.locator('tr', { hasText: `Refund ${tag}` });
    const landlord = register.locator('tr', { hasText: `Landlord ${tag}` });
    await expect(landlord).toBeVisible();

    await page.getByRole('button', { name: /^Filters/ }).click();
    const panel = page.getByRole('region', { name: 'Filters' });
    await panel.getByRole('button', { name: /^Amount/ }).click();
    await panel.getByLabel('At least').fill('40');
    await panel.getByLabel('At most').fill('50');
    await panel.getByLabel('At most').press('Tab');

    // Both sides of 42.50 are listed: the sign is not part of the amount.
    await expect(landlord).toHaveCount(0);
    await expect(shop).toBeVisible();
    await expect(refund).toBeVisible();

    await panel.getByRole('button', { name: 'Money out' }).click();
    await expect(refund).toHaveCount(0);
    await expect(shop).toBeVisible();
  });

  test('Clear all can be taken back, and a dead end says which filter to drop', async ({
    authedPage: page,
    api,
  }) => {
    const { tag, account, payee } = await seed(api);
    await page.goto(`/transactions?accountIds=${account.id}&payeeIds=${payee.id}`);
    const register = page.locator('table tbody');
    const shop = register.locator('tr', { hasText: `Corner Shop ${tag}` });
    const landlord = register.locator('tr', { hasText: `Landlord ${tag}` });
    await expect(shop).toBeVisible();
    await expect(landlord).toHaveCount(0);

    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Clear all' }).click();
    await expect(landlord).toBeVisible();
    await main.getByRole('button', { name: 'Undo' }).click();
    await expect(landlord).toHaveCount(0);
    await expect(shop).toBeVisible();

    await page.getByRole('combobox', { name: 'Search', exact: true }).fill('nothing says this');
    await expect(page.getByText('No transactions match these filters')).toBeVisible();
    await page.getByRole('button', { name: 'Clear the search' }).click();
    await expect(shop).toBeVisible();
  });

  // Next drops a push that has not landed when a replace follows, and the
  // replace then takes the place of the entry before it. A jump learns the
  // linked row's page while its own push is on the way, so Back could skip the
  // filters it came from. The router's request is held back to make the page
  // answer first every time.
  test('going to a linked transaction shows its row, and Back returns to the filters', async ({
    authedPage: page,
    api,
  }) => {
    const tag = uniqueId();
    const everyday = await createAccount(api, { name: `Everyday ${tag}`, openingBalance: 5000 });
    const savings = await createAccount(api, { name: `Savings ${tag}`, accountType: 'SAVINGS' });
    await createTransfer(api, {
      fromAccountId: everyday.id,
      toAccountId: savings.id,
      amount: 123.45,
      transactionDate: '2024-03-05',
    });
    // Newer rows than one page holds, so the linked row is on page 2.
    for (let done = 0; done < 55; done += 11) {
      await Promise.all(
        Array.from({ length: 11 }, () =>
          createTransaction(api, {
            accountId: savings.id,
            amount: -1,
            transactionDate: '2024-03-20',
          }),
        ),
      );
    }

    await page.route(/\/transactions\?.*_rsc=/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.goto(
      `/transactions?accountIds=${everyday.id}&startDate=2024-03-01&endDate=2024-03-10`,
    );
    const row = page.locator('table tbody tr', { hasText: '123.45' });
    await expect(row).toBeVisible();

    await row.click({ button: 'right' });
    await page.getByRole('button', { name: /Go to linked transaction/ }).click();

    await expect(page).toHaveURL(new RegExp(`accountIds=${savings.id}`));
    await expect(page).toHaveURL(/page=2/);
    expect(page.url()).not.toContain('startDate');
    // From this side the money came from the other account.
    await expect(row.getByRole('button', { name: `Everyday ${tag} \u2192` })).toBeVisible();
    await expect(row).toBeInViewport();

    await page.goBack();
    await expect(page).toHaveURL(/startDate=2024-03-01/);
    await expect(page).toHaveURL(new RegExp(`accountIds=${everyday.id}`));
    await expect(row.getByRole('button', { name: `\u2192 Savings ${tag}` })).toBeVisible();
  });

  test('the account panel\'s switcher shows every account that matches, and still switches in one click', async ({
    authedPage: page,
    api,
  }) => {
    const names = { visa: `Visa ${uniqueId()}`, master: `Master ${uniqueId()}`, chequing: `Everyday ${uniqueId()}` };
    const visa = await createAccount(api, { name: names.visa, accountType: 'CREDIT_CARD' });
    const master = await createAccount(api, { name: names.master, accountType: 'CREDIT_CARD' });
    const chequing = await createAccount(api, { name: names.chequing });
    for (const account of [visa, master, chequing]) {
      await createTransaction(api, { accountId: account.id, amount: -10, payeeName: `Shop ${account.id}` });
    }
    const row = (accountId: string) => page.locator('tr', { hasText: `Shop ${accountId}` });

    await page.goto(`/transactions?accountId=${visa.id}`);
    await expect(row(visa.id)).toBeVisible();
    const caret = page.getByRole('button', { name: 'Switch to another account' });
    const menu = page.getByRole('dialog', { name: 'Switch to another account' });

    await caret.click();
    await menu.getByRole('menuitem', { name: names.chequing }).click();
    await expect(row(chequing.id)).toBeVisible();
    await expect(row(visa.id)).toHaveCount(0);

    await caret.click();
    await menu.getByRole('button', { name: 'Filter', exact: true }).click();
    await menu.getByRole('button', { name: 'Type' }).click();
    await menu.getByRole('button', { name: 'Credit Card', exact: true }).click();
    await menu.getByRole('button', { name: 'Show these 2 accounts' }).click();
    await expect(row(visa.id)).toBeVisible();
    await expect(row(master.id)).toBeVisible();
    await expect(row(chequing.id)).toHaveCount(0);
  });
});
