import { expect, type Page } from '@playwright/test';

/** Leaves the budget wizard as it was found: the draft it kept would be offered next time. */
export async function leaveBudgetWizard(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save and exit' }).click();
  const card = page.getByRole('region', { name: 'Unfinished budget' });
  await card.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Create Budget' })).toHaveCount(0);
}
