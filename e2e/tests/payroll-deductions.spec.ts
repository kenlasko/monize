import { test, expect } from '../fixtures';
import {
  createAccount,
  createCategory,
  createPayrollDeductionRule,
  createScheduledTransaction,
} from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// Smoke of the Payroll Deductions tool (docs/specs/payroll-deductions.md).
// The paycheque is seeded through the API as a split scheduled deposit: a
// gross income line and a negative deduction line, the shape the rule form
// offers. Rules are created, read and deleted through the UI, and each change
// is re-checked after a reload.
async function seedPaycheque(api: Parameters<typeof createAccount>[0]) {
  const account = await createAccount(api, { name: `Payroll Account ${uniqueId()}` });
  const salary = await createCategory(api, { name: `Salary ${uniqueId()}`, type: 'income' });
  const deduction = await createCategory(api, { name: `EI ${uniqueId()}`, type: 'expense' });
  const bill = await createScheduledTransaction(api, {
    accountId: account.id,
    name: `Paycheque ${uniqueId()}`,
    amount: 2436,
    frequency: 'BIWEEKLY',
    splits: [
      { amount: 2500, categoryId: salary.id },
      { amount: -64, categoryId: deduction.id },
    ],
  });
  return { bill, deduction };
}

test.describe('Payroll deductions', () => {
  test('reaches the tool from the Taxes landing page', async ({ authedPage: page }) => {
    await page.goto('/taxes');
    await expect(page.getByRole('heading', { name: 'Taxes', exact: true })).toBeVisible();

    await page.getByRole('link', { name: /payroll deductions/i }).click();

    await expect(page).toHaveURL(/\/taxes\/payroll-deductions$/);
    await expect(page.getByRole('heading', { name: 'No deduction rules yet' })).toBeVisible();
  });

  test('creates a rule through the UI', async ({ authedPage: page, api }) => {
    const { bill, deduction } = await seedPaycheque(api);

    await page.goto('/taxes/payroll-deductions');

    // Client-rendered: retry the click until the dialog opens, rather than
    // clicking once before the handler hydrates.
    const dialog = page.getByRole('dialog');
    await expect(async () => {
      await page.getByRole('button', { name: '+ New Rule' }).click();
      await expect(dialog).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30000 });

    await dialog.getByLabel('Payroll scheduled bill').selectOption({ label: bill.name });
    // The category field is a Combobox; only the bill's deduction lines are offered.
    await dialog.getByPlaceholder('Select a deduction line').click();
    await page.getByText(deduction.name, { exact: true }).click();
    // The bill's own line supplies the expected amount.
    await expect(dialog.getByText(/The bill's line deducts .*64\.00 per paycheque\./)).toBeVisible();
    await dialog.getByLabel('Yearly maximum').fill('1077.48');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(dialog).toBeHidden();
    const row = page.locator('tr', { hasText: deduction.name });
    await expect(row).toContainText(bill.name);
    await expect(row).toContainText('1,077.48');
    await expect(row).toContainText("From the bill's line");

    await page.reload();
    await expect(page.locator('tr', { hasText: deduction.name })).toContainText('1,077.48');
  });

  test('shows a seeded rule and its year-to-date figures', async ({ authedPage: page, api }) => {
    const { bill, deduction } = await seedPaycheque(api);
    await createPayrollDeductionRule(api, {
      scheduledTransactionId: bill.id,
      categoryId: deduction.id,
      yearlyMaximum: 1077.48,
    });

    await page.goto('/taxes/payroll-deductions');

    await expect(page.locator('tr', { hasText: deduction.name })).toContainText(bill.name);

    // The year-to-date table is collapsed until asked for.
    const yearToDate = page.getByRole('region', { name: 'Paid this period' });
    await expect(yearToDate).toHaveCount(0);
    await page.getByRole('button', { name: 'Show year-to-date' }).click();
    // Nothing has posted, so the whole maximum is still to collect.
    await expect(yearToDate.locator('tr', { hasText: deduction.name })).toContainText('1,077.48');
    await page.getByRole('button', { name: 'Hide year-to-date' }).click();
    await expect(yearToDate).toHaveCount(0);
  });

  test('deletes a rule through the UI', async ({ authedPage: page, api }) => {
    const { bill, deduction } = await seedPaycheque(api);
    await createPayrollDeductionRule(api, {
      scheduledTransactionId: bill.id,
      categoryId: deduction.id,
      yearlyMaximum: 500,
    });

    await page.goto('/taxes/payroll-deductions');
    await page.getByRole('button', { name: `Delete ${deduction.name}`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'No deduction rules yet' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'No deduction rules yet' })).toBeVisible();
    await expect(page.locator('tr', { hasText: deduction.name })).toHaveCount(0);
  });
});
