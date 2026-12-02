import { test, expect } from '../fixtures';
import { createAccount, createScheduledTransaction } from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// Issue #2365: the Upcoming Bills report summed a split schedule made only of
// transfer lines as a bill. The calendar and the bills page already classify
// through `occurrenceKind`; the totals now do too.

function lastDayOfThisMonth(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

test.describe('Upcoming Bills report totals', () => {
  test('keeps a split made only of transfer lines out of the money total', async (
    { authedPage: page, api },
    testInfo,
  ) => {
    const checking = await createAccount(api);
    const savings = await createAccount(api);
    const card = await createAccount(api);
    const due = lastDayOfThisMonth();
    const rent = `E2E Rent ${uniqueId()}`;
    const sweep = `E2E Sweep ${uniqueId()}`;

    await createScheduledTransaction(api, {
      accountId: checking.id,
      name: rent,
      amount: -1500,
      nextDueDate: due,
    });
    await createScheduledTransaction(api, {
      accountId: checking.id,
      name: sweep,
      amount: -900,
      nextDueDate: due,
      splits: [
        { amount: -600, transferAccountId: savings.id },
        { amount: -300, transferAccountId: card.id },
      ],
    });

    await page.goto('/reports/upcoming-bills');
    await expect(page.getByText('This Month', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('upcoming-bills-totals.png'), fullPage: true });

    // Both occurrences are counted; only the bill's $1,500 is a money total.
    const summary = page.getByText('This Month', { exact: true }).locator('xpath=..');
    await expect(summary).toContainText('1,500');
    await expect(summary).not.toContainText('2,400');
  });
});
