import { test, expect } from '../fixtures';
import {
  createAccount,
  createCategory,
  createRetirementPlan,
  createTransfer,
} from '../helpers/factories';
import { uniqueId, type ApiClient } from '../helpers/api';
import { chooseIconSelectOption } from '../helpers/select';

// Smoke of the Retirement Accounts tool (docs/specs/retirement-accounts.md).
// The ledger is seeded through the API: one transfer into the plan's account
// under the contribution category. The plan and the year's figure are entered
// through the UI, and each change is re-checked after a reload.
async function seedContribution(api: ApiClient) {
  const chequing = await createAccount(api, { name: `Chequing ${uniqueId()}` });
  const retirement = await createAccount(api, {
    name: `Retirement ${uniqueId()}`,
    accountType: 'SAVINGS',
  });
  const category = await createCategory(api, {
    name: `Contributions ${uniqueId()}`,
    type: 'transfer',
  });
  await createTransfer(api, {
    fromAccountId: chequing.id,
    toAccountId: retirement.id,
    amount: 1500,
    categoryId: category.id,
  });
  return { retirement, category };
}

test.describe('Retirement accounts', () => {
  test('reaches the tool from the Taxes landing page', async ({ authedPage: page }) => {
    await page.goto('/taxes');
    await expect(page.getByRole('heading', { name: 'Taxes', exact: true })).toBeVisible();

    await page.getByRole('link', { name: /retirement accounts/i }).click();

    await expect(page).toHaveURL(/\/taxes\/retirement-accounts$/);
    await expect(page.getByRole('heading', { name: 'No retirement plans yet' })).toBeVisible();
  });

  test('creates a plan, enters a year and shows what is left', async ({ authedPage: page, api }) => {
    const { retirement, category } = await seedContribution(api);
    const planName = `Plan ${uniqueId()}`;

    await page.goto('/taxes/retirement-accounts');

    // Client-rendered: retry the click until the dialog opens, rather than
    // clicking once before the handler hydrates.
    const dialog = page.getByRole('dialog');
    await expect(async () => {
      await page.getByRole('button', { name: '+ New Plan' }).click();
      await expect(dialog).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30000 });

    await dialog.getByLabel('Plan Name').fill(planName);
    await chooseIconSelectOption(dialog.getByLabel('Account', { exact: true }), {
      value: retirement.id,
    });
    await dialog.getByPlaceholder('Search categories...').click();
    await page.getByText(category.name, { exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();

    // No figure yet: what is used is shown, and no bar.
    const card = page.getByRole('region', { name: planName });
    await expect(card.getByText('Not entered')).toBeVisible();
    await expect(card.getByText(/1,500\.00 used/)).toBeVisible();
    await expect(card.getByRole('progressbar')).toHaveCount(0);

    await card.getByRole('button', { name: /^Enter figures for \d{4}$/ }).click();
    // The dialog focuses its first field a frame after opening; typing before
    // that would land there instead.
    await expect(dialog.getByRole('textbox', { name: 'Deadline' })).toBeFocused();
    await dialog.getByLabel(/^Contribution limit \(/).fill('6000');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();

    const bar = card.getByRole('progressbar', { name: 'Contribution limit' });
    await expect(bar).toHaveAttribute('aria-valuenow', '1500');
    await expect(bar).toHaveAttribute('aria-valuemax', '6000');
    await expect(card.getByText(/4,500\.00 left/)).toBeVisible();

    await page.reload();
    await expect(card.getByText(/4,500\.00 left/)).toBeVisible();
  });

  test('steps to another plan year and deletes the plan', async ({ authedPage: page, api }) => {
    const { retirement, category } = await seedContribution(api);
    const plan = await createRetirementPlan(api, {
      accountId: retirement.id,
      categoryId: category.id,
    });

    await page.goto('/taxes/retirement-accounts');
    const card = page.getByRole('region', { name: plan.name });
    await expect(card.getByText(/1,500\.00 used/)).toBeVisible();

    // The contribution is dated today, so the year before holds none of it.
    await card.getByRole('button', { name: `Previous plan year of ${plan.name}` }).click();
    await expect(card.getByText(/\b0\.00 used/)).toBeVisible();

    await card.getByRole('button', { name: `Delete ${plan.name}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'No retirement plans yet' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'No retirement plans yet' })).toBeVisible();
  });
});
