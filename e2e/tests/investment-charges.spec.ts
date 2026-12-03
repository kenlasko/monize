import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import {
  addBudgetCategory,
  createBudget,
  createCategory,
  createInvestmentAccountPair,
  createInvestmentTransaction,
  createSecurity,
  createSplitTransaction,
  type CreatedInvestmentPair,
} from '../helpers/factories';
import { rawApiRequest, uniqueId, type ApiClient } from '../helpers/api';
import { chooseIconSelectOption } from '../helpers/select';

// Investment charges (docs/specs/investment-charges.md, sub-issue #2664): an
// investment transaction owns a list of fee and tax lines, a distribution
// deposits its gross less them, and a categorized line reaches the category
// reports and the budgets. The pair, the security and the categories are seeded
// through the API; the trade that is the subject of each test is entered in the
// UI where the form is the point, and every result is re-read after a reload.
//
// Not covered here: the description-as-cash-payee preference (sub-issue #2663).
// It has not landed, so there is nothing to drive; add its test with it.

interface ChargeView {
  kind: 'FEE' | 'TAX';
  amount: number;
  categoryId: string | null;
  memo: string | null;
}

interface InvestmentRow {
  id: string;
  action: string;
  commission: number;
  totalAmount: number;
  grossAmount: number | null;
  incomeCategoryId: string | null;
  charges?: ChargeView[];
}

const today = (): string => new Date().toISOString().slice(0, 10);
const symbolFor = (): string => `Z${uniqueId().slice(-5).toUpperCase()}`;

/** The account's investment rows, newest first, as the register's own endpoint lists them. */
async function investmentRows(
  api: ApiClient,
  accountId: string,
): Promise<InvestmentRow[]> {
  const page = await api.get<{ data: InvestmentRow[] }>(
    `/investment-transactions?accountIds=${accountId}&limit=50`,
  );
  return page.data;
}

/** The cash account's rows, as the cash register lists them. */
async function cashRows(
  api: ApiClient,
  accountId: string,
): Promise<{ id: string; amount: number; categoryId: string | null }[]> {
  const page = await api.get<{
    data: { id: string; amount: number; categoryId: string | null }[];
  }>(`/transactions?accountIds=${accountId}&limit=50`);
  return page.data;
}

async function accountBalance(
  api: ApiClient,
  accountId: string,
): Promise<number> {
  const account = await api.get<{ currentBalance: number }>(
    `/accounts/${accountId}`,
  );
  return Number(account.currentBalance);
}

async function spendingByCategory(api: ApiClient) {
  const year = new Date().getFullYear();
  return api.get<{
    data: { categoryId: string | null; categoryName: string; total: number }[];
    tradingCharges?: number | null;
  }>(
    `/built-in-reports/spending-by-category?startDate=${year}-01-01&endDate=${today()}`,
  );
}

/** Seeds the account pair and a security every test in this file needs. */
async function seedPair(api: ApiClient): Promise<{
  pair: CreatedInvestmentPair;
  security: { id: string; symbol: string; name: string };
}> {
  const pair = await createInvestmentAccountPair(api, {
    name: `Charges ${uniqueId()}`,
    openingBalance: 50000,
  });
  const security = await createSecurity(api, {
    symbol: symbolFor(),
    name: `Charged ${uniqueId()}`,
  });
  return { pair, security };
}

/** Open the New Investment Transaction dialog with the account and type chosen. */
async function openNewTransaction(
  page: Page,
  pair: CreatedInvestmentPair,
  action: string,
) {
  await page.goto('/investments');
  await page.getByRole('button', { name: /\+ New Transaction/i }).click();
  await page.getByRole('button', { name: 'Investment Transaction' }).click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('heading', { name: 'New Investment Transaction' }),
  ).toBeVisible();
  await chooseIconSelectOption(dialog.getByLabel('Brokerage Account'), {
    value: pair.brokerageAccount.id,
  });
  await dialog.getByLabel('Transaction Type').selectOption(action);
  return dialog;
}

async function chooseSecurity(
  page: Page,
  dialog: ReturnType<Page['getByRole']>,
  symbol: string,
) {
  await dialog.getByRole('textbox', { name: 'Security', exact: true }).click();
  await page.getByText(`${symbol} - `, { exact: false }).first().click();
}

/** Pick a category in a charge line's picker (a portal list at the page root). */
async function chooseChargeCategory(
  page: Page,
  dialog: ReturnType<Page['getByRole']>,
  line: number,
  name: string,
) {
  await dialog
    .getByRole('textbox', { name: `Category of fee or tax ${line}` })
    .click();
  await page.locator('[data-option-index]', { hasText: name }).first().click();
}

test.describe('Investment charges', () => {
  test('records a BUY with two fees and a tax, keeps them in the basis and in the category report', async ({
    authedPage: page,
    api,
  }) => {
    const { pair, security } = await seedPair(api);
    const brokerageFee = await createCategory(api, {
      name: `Brokerage fees ${uniqueId()}`,
    });
    const stampDuty = await createCategory(api, {
      name: `Stamp duty ${uniqueId()}`,
    });

    const dialog = await openNewTransaction(page, pair, 'BUY');
    await chooseSecurity(page, dialog, security.symbol);
    await dialog.getByLabel('Quantity (Shares)').fill('10');
    await dialog.getByLabel(/Price per Share/).fill('100');

    const add = dialog.getByRole('button', { name: 'Add Fee or Tax' });
    await add.click();
    await dialog
      .getByRole('textbox', { name: 'Amount of fee or tax 1' })
      .fill('4.95');
    await chooseChargeCategory(page, dialog, 1, brokerageFee.name);
    await add.click();
    await dialog
      .getByRole('textbox', { name: 'Amount of fee or tax 2' })
      .fill('2.50');
    await add.click();
    await dialog
      .getByRole('textbox', { name: 'Amount of fee or tax 3' })
      .fill('1');
    await dialog
      .getByRole('combobox', { name: 'Type of fee or tax 3' })
      .selectOption('TAX');
    await chooseChargeCategory(page, dialog, 3, stampDuty.name);

    // The totals row names the three figures the lines come to (the table's
    // copy; the phone's card list holds a hidden twin).
    const totals = dialog
      .getByTestId('charges-table')
      .getByTestId('charges-totals');
    await expect(totals).toContainText('Fees: $7.45');
    await expect(totals).toContainText('Taxes: $1.00');
    await expect(totals).toContainText('Total charges: $8.45');

    await dialog.getByRole('button', { name: 'Create Transaction' }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15000 });

    // Persisted: one row, three lines, the commission their sum, the charges in
    // what the trade came to (1000 of shares plus 8.45).
    await expect(async () => {
      const rows = await investmentRows(api, pair.brokerageAccount.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].commission).toBe(8.45);
      expect(rows[0].totalAmount).toBe(1008.45);
      expect(rows[0].charges).toMatchObject([
        { kind: 'FEE', amount: 4.95, categoryId: brokerageFee.id },
        { kind: 'FEE', amount: 2.5, categoryId: null },
        { kind: 'TAX', amount: 1, categoryId: stampDuty.id },
      ]);
    }).toPass({ timeout: 15000 });
    expect(await accountBalance(api, pair.cashAccount.id)).toBe(
      50000 - 1008.45,
    );

    // The register row says it, after a reload: in the Normal view the
    // Fees/Taxes column carries the lines' sum (the per-line pills under the
    // symbol were dropped as a repeat of it); the lines themselves were read
    // back above.
    await page.reload();
    const row = page.getByRole('row', { name: new RegExp(security.symbol) });
    await expect(row.first()).toContainText('$8.45', { timeout: 15000 });
    await expect(row.first()).toContainText('$1,008.45');

    // The categorized charges are category expenses (the uncategorized 2.50 is
    // counted nowhere new), and the report discloses that they are also inside
    // the investment's cost basis.
    const report = await spendingByCategory(api);
    const byName = Object.fromEntries(
      report.data.map((item) => [item.categoryName, item.total]),
    );
    expect(byName[brokerageFee.name]).toBe(4.95);
    expect(byName[stampDuty.name]).toBe(1);
    expect(report.tradingCharges).toBe(5.95);

    await page.goto('/reports/spending-by-category');
    await expect(
      page.getByRole('heading', { name: 'Spending by Category' }),
    ).toBeVisible();
    // The report formats whole units, so 5.95 reads $6.
    await expect(page.getByTestId('trading-charges-note')).toContainText(
      '$6',
      { timeout: 15000 },
    );
    await expect(page.getByTestId('trading-charges-note')).toContainText(
      'cost basis',
    );
  });

  test('deposits a dividend net of three taxes, reports the gross under its income category and counts the taxes in a budget', async ({
    authedPage: page,
    api,
  }) => {
    const { pair, security } = await seedPair(api);
    const taxCategory = await createCategory(api, {
      name: `Withholding ${uniqueId()}`,
    });
    const incomeCategory = await createCategory(api, {
      name: `Dividends ${uniqueId()}`,
      type: 'income',
    });
    const budget = await createBudget(api, { name: `Taxes ${uniqueId()}` });
    await addBudgetCategory(api, budget.id, {
      categoryId: taxCategory.id,
      amount: 100,
    });

    const dialog = await openNewTransaction(page, pair, 'DIVIDEND');
    await chooseSecurity(page, dialog, security.symbol);
    await dialog.getByLabel('Gross Amount').fill('100');
    for (const [index, amount] of ['15', '9.40', '0.60'].entries()) {
      await dialog.getByRole('button', { name: 'Add Fee or Tax' }).click();
      await dialog
        .getByRole('textbox', { name: `Amount of fee or tax ${index + 1}` })
        .fill(amount);
      await dialog
        .getByRole('combobox', { name: `Type of fee or tax ${index + 1}` })
        .selectOption('TAX');
      await chooseChargeCategory(page, dialog, index + 1, taxCategory.name);
    }
    await dialog.getByRole('textbox', { name: 'Income Category' }).click();
    await page
      .locator('[data-option-index]', { hasText: incomeCategory.name })
      .first()
      .click();

    // 100.00 gross, 25.00 of taxes, 75.00 deposited.
    await expect(dialog.getByLabel('Net deposited')).toHaveValue(/^75(\.0+)?$/);

    await dialog.getByRole('button', { name: 'Create Transaction' }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15000 });

    await expect(async () => {
      const rows = await investmentRows(api, pair.brokerageAccount.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action: 'DIVIDEND',
        commission: 25,
        totalAmount: 75,
        grossAmount: 100,
        incomeCategoryId: incomeCategory.id,
      });
      expect(rows[0].charges).toHaveLength(3);
    }).toPass({ timeout: 15000 });

    // The cash account received the net, on a row that stays uncategorized.
    expect(await accountBalance(api, pair.cashAccount.id)).toBe(50075);
    const cash = await cashRows(api, pair.cashAccount.id);
    const deposit = cash.find((row) => Number(row.amount) === 75);
    expect(deposit, 'the 75.00 deposit in the cash register').toBeDefined();
    expect(deposit?.categoryId ?? null).toBeNull();

    // A reload re-reads it: the register says the gross and the income category.
    await page.reload();
    const row = page
      .getByRole('row', { name: new RegExp(security.symbol) })
      .first();
    await expect(row).toContainText('Gross $100.00', { timeout: 15000 });
    await expect(row).toContainText(incomeCategory.name);
    // The Fees/Taxes column: the three taxes' sum.
    await expect(row).toContainText('$25.00');

    // The category report: the taxes are a 25.00 expense under their category,
    // and the gross is 100.00 of income under the income category. A dividend's
    // withholding is not a trading charge, so no "also inside the gain" note.
    const spending = await spendingByCategory(api);
    expect(
      spending.data.find((item) => item.categoryName === taxCategory.name)
        ?.total,
    ).toBe(25);
    expect(spending.tradingCharges ?? 0).toBe(0);
    const year = new Date().getFullYear();
    const income = await api.get<{
      data: { categoryName: string; total: number }[];
    }>(
      `/built-in-reports/income-by-source?startDate=${year}-01-01&endDate=${today()}`,
    );
    expect(
      income.data.find((item) => item.categoryName === incomeCategory.name)
        ?.total,
    ).toBe(100);

    await page.goto('/reports/spending-by-category');
    await expect(
      page.getByRole('heading', { name: 'Spending by Category' }),
    ).toBeVisible();
    await expect(page.getByText(taxCategory.name).first()).toBeVisible({
      timeout: 15000,
    });

    // The budget's actual for the tax category is the 25.00 withheld.
    await page.goto(`/budgets/${budget.id}`);
    await expect(page.getByRole('heading', { name: budget.name })).toBeVisible({
      timeout: 15000,
    });
    await expect(async () => {
      await page.reload();
      await expect(page.getByText(taxCategory.name).first()).toBeVisible({
        timeout: 5000,
      });
      await expect(page.getByText(/\$25(\.00)?\b/).first()).toBeVisible({
        timeout: 5000,
      });
    }).toPass({ timeout: 30000 });
  });

  test('opens a legacy single-commission row as one fee, and a changed commission resizes it', async ({
    authedPage: page,
    api,
  }) => {
    const { pair, security } = await seedPair(api);
    const legacy = await createInvestmentTransaction(api, {
      accountId: pair.brokerageAccount.id,
      fundingAccountId: pair.cashAccount.id,
      securityId: security.id,
      action: 'BUY',
      quantity: 10,
      price: 100,
      commission: 5,
    });

    await page.goto('/investments');
    const row = page
      .getByRole('row', { name: new RegExp(security.symbol) })
      .first();
    await expect(row).toBeVisible({ timeout: 15000 });
    await row.getByRole('button', { name: 'Edit' }).click();

    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByRole('heading', { name: 'Edit Transaction' }),
    ).toBeVisible();
    // The commission opens as one uncategorized fee line of 5.00 and no more.
    const amount = dialog.getByRole('textbox', { name: 'Amount of fee or tax 1' });
    await expect(amount).toHaveValue(/5(\.00)?/);
    await expect(
      dialog.getByRole('textbox', { name: 'Amount of fee or tax 2' }),
    ).toHaveCount(0);

    await amount.fill('7.50');
    await dialog.getByRole('button', { name: 'Update Transaction' }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15000 });

    await expect(async () => {
      const rows = await investmentRows(api, pair.brokerageAccount.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(legacy.id);
      expect(rows[0].commission).toBe(7.5);
      expect(rows[0].charges).toMatchObject([{ kind: 'FEE', amount: 7.5 }]);
      expect(rows[0].charges).toHaveLength(1);
    }).toPass({ timeout: 15000 });

    await page.reload();
    await expect(
      page.getByRole('row', { name: new RegExp(security.symbol) }).first(),
    ).toContainText('$7.50', { timeout: 15000 });
  });

  test('refuses a legacy commission that changes a row with several lines, naming them, and leaves it as it was', async ({
    page,
    api,
    user,
  }) => {
    void user;
    const { pair, security } = await seedPair(api);
    const row = await api.post<InvestmentRow>('/investment-transactions', {
      accountId: pair.brokerageAccount.id,
      fundingAccountId: pair.cashAccount.id,
      securityId: security.id,
      action: 'BUY',
      transactionDate: today(),
      quantity: 10,
      price: 100,
      charges: [
        { kind: 'FEE', amount: 4.95 },
        { kind: 'TAX', amount: 1 },
      ],
    });

    // A single commission cannot say which of two lines changes: refused, and
    // the message names the lines.
    const changed = await rawApiRequest(
      page.request,
      'PATCH',
      `/investment-transactions/${row.id}`,
      { commission: 9 },
    );
    expect(changed.status()).toBe(400);
    expect(await changed.text()).toContain('2 charge lines');

    // The same commission resent unchanged is a no-op, not a refusal.
    const unchanged = await rawApiRequest(
      page.request,
      'PATCH',
      `/investment-transactions/${row.id}`,
      { commission: 5.95 },
    );
    expect(unchanged.ok()).toBeTruthy();

    const [stored] = await investmentRows(api, pair.brokerageAccount.id);
    expect(stored.commission).toBe(5.95);
    expect(stored.charges).toMatchObject([
      { kind: 'FEE', amount: 4.95 },
      { kind: 'TAX', amount: 1 },
    ]);
  });

  test('keeps the fees and taxes of an investment line inside a split transaction', async ({
    authedPage: page,
    api,
  }) => {
    const { pair, security } = await seedPair(api);
    const feeCategory = await createCategory(api, {
      name: `Split fee ${uniqueId()}`,
    });
    const taxCategory = await createCategory(api, {
      name: `Split tax ${uniqueId()}`,
    });
    const other = await createCategory(api, {
      name: `Split other ${uniqueId()}`,
    });

    // A BUY of 10 at 100 with a 4.95 fee and a 15.00 tax is -1019.95; a
    // 50.00 expense line beside it makes the parent -1069.95.
    const payeeName = `Broker statement ${uniqueId()}`;
    const parent = await createSplitTransaction(api, {
      accountId: pair.cashAccount.id,
      amount: -1069.95,
      payeeName,
      splits: [
        {
          amount: -1019.95,
          investment: {
            action: 'BUY',
            securityId: security.id,
            quantity: 10,
            price: 100,
            charges: [
              { kind: 'FEE', amount: 4.95, categoryId: feeCategory.id },
              { kind: 'TAX', amount: 15, categoryId: taxCategory.id },
            ],
          },
        },
        { amount: -50, categoryId: other.id },
      ],
    });

    // The parent's read hands the editor the lines it was saved with.
    const read = await api.get<{
      splits: { investmentTransaction?: InvestmentRow }[];
    }>(`/transactions/${parent.id}`);
    const line = read.splits.find((s) => s.investmentTransaction)
      ?.investmentTransaction;
    expect(line?.commission).toBe(19.95);
    expect(line?.charges).toMatchObject([
      { kind: 'FEE', amount: 4.95, categoryId: feeCategory.id },
      { kind: 'TAX', amount: 15, categoryId: taxCategory.id },
    ]);
    expect(await accountBalance(api, pair.cashAccount.id)).toBe(
      50000 - 1069.95,
    );

    // The editor opens on them, and saving without touching them keeps them.
    await page.goto('/transactions');
    const row = page.getByRole('row', { name: new RegExp(payeeName) }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    await row.click();
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByRole('textbox', { name: 'Amount of fee or tax 1' }),
    ).toHaveValue(/4\.95/, { timeout: 15000 });
    await expect(
      dialog.getByRole('textbox', { name: 'Amount of fee or tax 2' }),
    ).toHaveValue(/15(\.00)?/);
    await dialog.getByRole('button', { name: /^Update Transaction$/ }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15000 });

    await page.reload();
    const after = await api.get<{
      splits: { investmentTransaction?: InvestmentRow }[];
    }>(`/transactions/${parent.id}`);
    expect(
      after.splits.find((s) => s.investmentTransaction)?.investmentTransaction
        ?.charges,
    ).toMatchObject([
      { kind: 'FEE', amount: 4.95, categoryId: feeCategory.id },
      { kind: 'TAX', amount: 15, categoryId: taxCategory.id },
    ]);

    // Both categorized lines are category expenses, beside the plain 50.00.
    const report = await spendingByCategory(api);
    const byName = Object.fromEntries(
      report.data.map((item) => [item.categoryName, item.total]),
    );
    expect(byName[feeCategory.name]).toBe(4.95);
    expect(byName[taxCategory.name]).toBe(15);
    expect(byName[other.name]).toBe(50);
  });
});
