import { test, expect } from '../fixtures';
import {
  createAccount,
  createCategory,
  createRetirementPlan,
  createTaxFormWithLine,
  createTransfer,
} from '../helpers/factories';
import { uniqueId, type ApiClient } from '../helpers/api';
import { chooseIconSelectOption } from '../helpers/select';

// Smoke of the Retirement Accounts tool (docs/specs/retirement-accounts.md).
// The ledger is seeded through the API: one transfer into the plan's account
// under the contribution category. The plan and the year's figure are entered
// through the UI, and each change is re-checked after a reload.
async function seedContribution(api: ApiClient, transactionDate?: string) {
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
    ...(transactionDate ? { transactionDate } : {}),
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
    const warning = card.getByRole('button', { name: /has a warning/ });
    await expect(warning).toBeVisible();

    // The current year's button comes before next year's.
    await card.getByRole('button', { name: /^Enter figures for \d{4}$/ }).first().click();
    // The dialog focuses its first field a frame after opening; typing before
    // that would land there instead.
    await expect(dialog.getByRole('textbox', { name: 'Deadline' })).toBeFocused();
    await dialog.getByLabel(/^Contribution limit \(/).fill('6000');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();

    const bar = card.getByRole('progressbar', { name: /^Contribution limit, plan year \d{4}$/ });
    await expect(bar).toHaveAttribute('aria-valuenow', '1500');
    await expect(bar).toHaveAttribute('aria-valuemax', '6000');
    await expect(card.getByText(/4,500\.00 left/)).toBeVisible();
    await expect(warning).toHaveCount(0);

    await page.reload();
    await expect(card.getByText(/4,500\.00 left/)).toBeVisible();
  });

  test('lists the plan years, keeps one open across pages and deletes the plan', async ({ authedPage: page, api }) => {
    // A contribution two years back, so the year between is listed with nothing used.
    const thisYear = new Date().getUTCFullYear();
    const { retirement, category } = await seedContribution(api, `${thisYear - 2}-06-15`);
    const plan = await createRetirementPlan(api, {
      accountId: retirement.id,
      categoryId: category.id,
    });

    await page.goto('/taxes/retirement-accounts');
    const card = page.getByRole('region', { name: plan.name });
    const yearButton = (year: number) => card.getByRole('button', { name: `Plan year ${year}` });
    const listed = card.getByRole('button', { name: /^Plan year \d{4}$/ });
    await expect(listed).toHaveText([`Plan year ${thisYear}`]);
    await card.getByRole('button', { name: 'Show Other Years' }).click();
    await expect(listed).toHaveText([
      `Plan year ${thisYear}`,
      `Plan year ${thisYear - 1}`,
      `Plan year ${thisYear - 2}`,
    ]);
    await expect(card.getByText(/1,500\.00 used/)).toBeVisible();
    await expect(yearButton(thisYear)).toHaveAttribute('aria-expanded', 'true');
    await expect(yearButton(thisYear - 2)).toHaveAttribute('aria-expanded', 'false');

    await yearButton(thisYear - 2).click();
    await expect(yearButton(thisYear - 2)).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('link', { name: 'Back to Taxes' }).click();
    await expect(page).toHaveURL(/\/taxes$/);
    await page.getByRole('link', { name: /retirement accounts/i }).click();
    await expect(yearButton(thisYear - 2)).toHaveAttribute('aria-expanded', 'true');

    await page.getByRole('button', { name: 'Collapse All' }).click();
    for (const year of [thisYear, thisYear - 1, thisYear - 2]) {
      await expect(yearButton(year)).toHaveAttribute('aria-expanded', 'false');
    }
    await card.getByRole('button', { name: 'Hide Other Years' }).click();
    await expect(listed).toHaveText([`Plan year ${thisYear}`]);

    await card.getByRole('button', { name: `Delete ${plan.name}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'No retirement plans yet' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'No retirement plans yet' })).toBeVisible();
  });

  test('reports a contribution made after the year ends on the earlier Tax Summary', async ({
    authedPage: page,
    api,
  }) => {
    // The RRSP-style window: the deadline is 1 March of the following year, so
    // a February contribution belongs to the year before its own. The years
    // are taken from today, never fixed, and stay inside the five the report
    // offers.
    const thisYear = new Date().getUTCFullYear();
    const planYear = thisYear - 2;
    const nextYear = planYear + 1;
    const { retirement, category } = await seedContribution(api, `${nextYear}-02-10`);
    const tax = await createTaxFormWithLine(api);
    const plan = await createRetirementPlan(api, {
      accountId: retirement.id,
      categoryId: category.id,
      deadline: { month: 3, day: 1 },
      tax: { treatment: 'DEDUCTIBLE', formId: tax.formId, lineId: tax.lineId },
    });
    const planRow = page.getByRole('row').filter({ hasText: `${plan.name}: Contribution` });

    await page.goto('/reports/tax-summary');
    await page.getByLabel('Tax year').selectOption(String(planYear));
    await expect(page.getByRole('heading', { name: `Tax year ${planYear}` })).toBeVisible();
    await expect(planRow).toHaveCount(1);
    await expect(planRow).toContainText('Retirement plan');
    await expect(planRow).toContainText(/\(.+ to .+\)/);
    await expect(planRow).toContainText('1,500.00');
    await expect(page.getByText(/count contributions in the plan's own contribution window/)).toBeVisible();

    // The year of the contribution's own date holds none of it.
    await page.getByLabel('Tax year').selectOption(String(nextYear));
    await expect(page.getByRole('heading', { name: `Tax year ${nextYear}` })).toBeVisible();
    await expect(page.getByText(plan.name)).toHaveCount(0);
  });
});
