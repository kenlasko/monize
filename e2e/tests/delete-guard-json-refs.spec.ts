import { test, expect } from '../fixtures';
import {
  createCategory,
  createCustomReport,
  createPayee,
  createReceiptParser,
  createTag,
  createTagRule,
} from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// A delete that would leave an id behind in JSON (a rule, a saved report, a
// receipt profile) is refused with the kind named and a link to the items.
// Seeded through the API; each test asserts the record survives a reload.
test.describe('Delete guard: references kept in JSON', () => {
  test('refuses deleting a tag that a rule names', async ({ authedPage: page, api }, testInfo) => {
    const tag = await createTag(api, { name: `Guarded Tag ${uniqueId()}` });
    await createTagRule(api, { tagIds: [tag.id] });

    await page.goto('/tags');
    const row = page.locator('tr', { hasText: tag.name });
    await expect(row).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('tag-list-before.png'), fullPage: true });

    const dialog = page.getByRole('dialog');
    // The list hydrates after first paint; retry the click until the dialog opens.
    await expect(async () => {
      await row.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(dialog).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30000 });

    await expect(dialog.getByRole('heading', { name: `Cannot delete "${tag.name}"` })).toBeVisible();
    await expect(dialog.getByRole('link', { name: '1 rule' })).toHaveAttribute('href', '/rules');
    await page.screenshot({ path: testInfo.outputPath('tag-delete-refused.png'), fullPage: true });

    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload();
    await expect(page.locator('tr', { hasText: tag.name })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('tag-still-listed.png'), fullPage: true });
  });

  test('refuses deleting a payee that only a saved report names', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const payee = await createPayee(api, { name: `Guarded Payee ${uniqueId()}` });
    await createCustomReport(api, { filters: { payeeIds: [payee.id] } });

    await page.goto('/payees');
    const row = page.locator('tr', { hasText: payee.name });
    await expect(row).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('payee-list-before.png'), fullPage: true });

    const dialog = page.getByRole('dialog');
    await expect(async () => {
      await row.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(dialog).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30000 });
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(dialog.getByRole('heading', { name: `Cannot delete "${payee.name}"` })).toBeVisible();
    await expect(dialog.getByRole('link', { name: '1 custom report' })).toHaveAttribute('href', '/reports');
    await page.screenshot({ path: testInfo.outputPath('payee-delete-refused.png'), fullPage: true });

    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload();
    await expect(page.locator('tr', { hasText: payee.name })).toBeVisible();
  });

  test('refuses deleting a category that a receipt profile names', async ({
    authedPage: page,
    api,
  }, testInfo) => {
    const category = await createCategory(api, { name: `Guarded Category ${uniqueId()}` });
    await createReceiptParser(api, { defaultCategoryId: category.id });

    await page.goto('/categories');
    const row = page.locator('tr', { hasText: category.name });
    await expect(row).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('category-list-before.png'), fullPage: true });

    const dialog = page.getByRole('dialog');
    await expect(async () => {
      await row.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(dialog).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30000 });
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(dialog.getByRole('heading', { name: `Cannot delete "${category.name}"` })).toBeVisible();
    await expect(dialog.getByRole('link', { name: '1 email receipt profile' })).toHaveAttribute(
      'href',
      '/settings/email-receipts',
    );
    await page.screenshot({ path: testInfo.outputPath('category-delete-refused.png'), fullPage: true });

    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload();
    await expect(page.locator('tr', { hasText: category.name })).toBeVisible();
  });
});
