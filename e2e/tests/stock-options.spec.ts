import { randomInt } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import type { ApiClient } from '../helpers/api';
import {
  createInvestmentAccountPair,
  createOptionSecurity,
  createSecurity,
  createSecurityPrice,
  type CreatedSecurity,
} from '../helpers/factories';
import { chooseIconSelectOption } from '../helpers/select';

// Stock options (docs/specs/stock-options.md). Each test seeds its account
// pair and stock through the API and drives the option screens in the UI:
// the security form's OCC prefill, the transaction form's contracts and
// exercise, and the Employee options panel with its grant and exercise forms.
// Dates are typed in the user's format, set to YYYY-MM-DD first.

interface InvestmentRow {
  id: string;
  action: string;
  securityId: string | null;
  quantity: number | string | null;
  price: number | string | null;
  totalAmount: number | string;
  linkedTransactionId: string | null;
  basisAdjustment: number | string | null;
}

interface HoldingRow {
  securityId: string;
  quantity: number | string;
  averageCost: number | string | null;
}

interface SecurityRow {
  id: string;
  symbol: string;
  securityType: string | null;
  underlyingSecurityId: string | null;
  optionRight: string | null;
  strikePrice: number | string | null;
  expirationDate: string | null;
  contractSize: number | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const today = () => ymd(new Date());

/**
 * A four-letter root: unique enough per user, and short enough that its OCC
 * symbol (root + 15 characters) fits the security symbol's 20.
 */
function stockRoot(): string {
  return Array.from({ length: 4 }, () => String.fromCharCode(65 + randomInt(26))).join('');
}

/** 17 December of the year after next: always ahead, an expiry a person would type. */
function futureExpiry(): string {
  return `${new Date().getUTCFullYear() + 2}-12-17`;
}

function occSymbol(root: string, expiry: string, right: 'C' | 'P', strike: number): string {
  const [y, m, d] = expiry.split('-');
  return `${root}${y.slice(2)}${m}${d}${right}${String(strike * 1000).padStart(8, '0')}`;
}

async function seedStock(api: ApiClient, price: number): Promise<CreatedSecurity> {
  const root = stockRoot();
  const stock = await createSecurity(api, { symbol: root, name: `Option Underlying ${root}` });
  await createSecurityPrice(api, stock.id, { priceDate: today(), closePrice: price });
  return stock;
}

async function investmentRows(api: ApiClient, accountId: string): Promise<InvestmentRow[]> {
  const page = await api.get<{ data: InvestmentRow[] }>(
    `/investment-transactions?accountIds=${accountId}&limit=50`,
  );
  return page.data;
}

/**
 * Opens the + New Transaction menu. The page reloads its figures after each
 * save, and a re-render can close the menu as it opens, so the open is retried
 * until its items show.
 */
async function openNewTransactionMenu(page: Page): Promise<void> {
  const item = page.getByRole('button', { name: 'Investment Transaction' });
  await expect(async () => {
    if ((await item.count()) === 0) {
      await page.getByRole('button', { name: /\+ New Transaction/i }).click();
    }
    await expect(item).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

/** Opens the New Investment Transaction form on the account and security. */
async function openTradeForm(
  page: Page,
  accountId: string,
  security: CreatedSecurity,
): Promise<Locator> {
  await openNewTransactionMenu(page);
  await page.getByRole('button', { name: 'Investment Transaction' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Investment Transaction' });
  await expect(dialog).toBeVisible();
  await chooseIconSelectOption(dialog.getByLabel('Brokerage Account'), { value: accountId });
  await dialog.getByRole('textbox', { name: 'Security', exact: true }).click();
  // The list renders at the page root; "SYMBOL - " names one security only.
  await page.getByText(`${security.symbol} - `, { exact: false }).first().click();
  return dialog;
}

/** Saves the form and waits for it to close. */
async function save(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: 'Create Transaction' }).click();
  await expect(dialog).toHaveCount(0, { timeout: 15_000 });
}

test.describe('Stock options', () => {
  test.beforeEach(async ({ api }) => {
    await api.patch('/users/preferences', { dateFormat: 'YYYY-MM-DD' });
  });

  test('creates an option security, its terms filled in from the OCC symbol', async ({
    authedPage: page,
    api,
  }) => {
    const stock = await seedStock(api, 55);
    const expiry = futureExpiry();
    const symbol = occSymbol(stock.symbol, expiry, 'C', 50);

    await page.goto('/securities');
    await page.getByRole('button', { name: '+ New Security' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Type', { exact: true }).selectOption('OPTION');
    await dialog.getByLabel('Symbol', { exact: true }).fill(symbol);
    await dialog.getByLabel('Name', { exact: true }).fill(`Call on ${stock.symbol}`);

    // The parse fills the empty terms; the underlying by its symbol.
    await expect(dialog.getByLabel('Call or put')).toHaveValue('CALL');
    await expect(dialog.getByLabel('Expiration date')).toHaveValue(expiry);
    await expect(dialog.getByLabel('Contract size')).toHaveValue('100');
    // The underlying's search box is named by its placeholder.
    await expect(
      dialog.getByRole('group', { name: 'Option details' }).getByPlaceholder('Search your securities...'),
    ).toHaveValue(new RegExp(`^${stock.symbol} - `));
    await dialog.getByRole('button', { name: 'Create Security' }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });

    await page.reload();
    await expect(page.locator('tr', { hasText: symbol })).toBeVisible();
    const stored = (await api.get<SecurityRow[]>('/securities')).find((s) => s.symbol === symbol);
    expect(stored).toMatchObject({
      securityType: 'OPTION',
      underlyingSecurityId: stock.id,
      optionRight: 'CALL',
      expirationDate: expiry,
      contractSize: 100,
    });
    expect(Number(stored?.strikePrice)).toBe(50);
  });

  test('buys to open 2 contracts, sells to close 1 and exercises 1 into the stock at the strike', async ({
    authedPage: page,
    api,
  }) => {
    const pairName = `Options ${stockRoot()}${stockRoot()}`;
    const pair = await createInvestmentAccountPair(api, { name: pairName, openingBalance: 20_000 });
    const accountId = pair.brokerageAccount.id;
    const stock = await seedStock(api, 62);
    const expiry = futureExpiry();
    const option = await createOptionSecurity(api, {
      symbol: occSymbol(stock.symbol, expiry, 'C', 50),
      underlyingSecurityId: stock.id,
      optionRight: 'CALL',
      strikePrice: 50,
      expirationDate: expiry,
    });

    await page.goto('/investments');

    // Buy to Open 2 contracts at a premium of 3.50: 200 shares, 700.00.
    let dialog = await openTradeForm(page, accountId, option);
    await dialog.getByLabel('Transaction Type').selectOption('BUY_TO_OPEN');
    await dialog.getByLabel('Contracts').fill('2');
    await dialog.getByLabel(/Price per Share/).fill('3.5');
    await save(dialog);

    // Sell to Close 1 contract at 5.00.
    dialog = await openTradeForm(page, accountId, option);
    await dialog.getByLabel('Transaction Type').selectOption('SELL_TO_CLOSE');
    await dialog.getByLabel('Contracts').fill('1');
    await dialog.getByLabel(/Price per Share/).fill('5');
    await save(dialog);

    // Exercise the last contract: it buys 100 shares at the strike.
    dialog = await openTradeForm(page, accountId, option);
    await dialog.getByLabel('Transaction Type').selectOption('EXERCISE');
    await dialog.getByLabel('Contracts').fill('1');
    await expect(dialog.getByTestId('exercise-summary')).toContainText(
      `Buys 100 ${stock.symbol} at the strike`,
    );
    await save(dialog);

    const rows = await investmentRows(api, accountId);
    const opened = rows.find((r) => r.action === 'BUY_TO_OPEN');
    expect(Number(opened?.quantity)).toBe(200);
    const closed = rows.find((r) => r.action === 'SELL_TO_CLOSE');
    expect(Number(closed?.quantity)).toBe(100);
    const exercise = rows.find((r) => r.action === 'EXERCISE');
    expect(Number(exercise?.quantity)).toBe(100);
    // The linked stock BUY at the strike carries the call's remaining 350.00.
    const stockLeg = rows.find((r) => r.id === exercise?.linkedTransactionId);
    expect(stockLeg).toMatchObject({ action: 'BUY', securityId: stock.id });
    expect(Number(stockLeg?.quantity)).toBe(100);
    expect(Number(stockLeg?.price)).toBe(50);
    expect(Number(stockLeg?.totalAmount)).toBe(5000);
    expect(Number(stockLeg?.basisAdjustment)).toBe(350);

    // The option is closed and the stock held at 5,000 + 350 = 53.50 a share.
    const holdings = await api.get<HoldingRow[]>(`/holdings?accountId=${accountId}`);
    const held = holdings.filter((h) => Number(h.quantity) !== 0);
    expect(held.map((h) => h.securityId)).toEqual([stock.id]);
    expect(Number(held[0].quantity)).toBe(100);
    expect(Number(held[0].averageCost)).toBeCloseTo(53.5, 4);

    // Persisted: after a reload the holdings show the one position.
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Holdings by Account' }),
    ).toBeVisible({ timeout: 15_000 });
    // The option's position is gone and the stock's is the one left.
    await expect(page.locator('button', { hasText: pairName }).first()).toContainText('1 position');
  });

  test('adds an employee option grant and exercises and holds part of it', async ({
    authedPage: page,
    api,
  }) => {
    const pair = await createInvestmentAccountPair(api, { openingBalance: 20_000 });
    const stock = await seedStock(api, 60);
    const now = new Date();
    // Two years and a month ago, so two yearly vests of 25% have passed.
    const grantDate = ymd(new Date(Date.UTC(now.getUTCFullYear() - 2, now.getUTCMonth() - 1, 1)));
    const expiry = ymd(new Date(Date.UTC(now.getUTCFullYear() + 8, now.getUTCMonth(), 1)));
    const name = `Grant ${stock.symbol}`;

    await page.goto('/investments');
    await openNewTransactionMenu(page);
    await page.getByRole('button', { name: 'Employee Option Grant' }).click();
    const grantForm = page.getByRole('dialog', { name: 'Add an employee option grant' });
    await expect(grantForm).toBeVisible();
    await chooseIconSelectOption(grantForm.getByLabel('Account', { exact: true }), {
      value: pair.brokerageAccount.id,
    });
    await grantForm.getByLabel('Name', { exact: true }).fill(name);
    await grantForm.getByRole('textbox', { name: 'Company stock' }).click();
    await page.getByText(`${stock.symbol} - `, { exact: false }).first().click();
    await grantForm.getByLabel('Grant date').fill(grantDate);
    await grantForm.getByLabel('Grant date').press('Tab');
    await grantForm.getByLabel('Expiration date').fill(expiry);
    await grantForm.getByLabel('Expiration date').press('Tab');
    await grantForm.getByLabel('Options granted').fill('100');
    await grantForm.getByLabel('Strike price').fill('40');
    // 25% after a year, then yearly: four vests of 25.
    await expect(grantForm.getByTestId('vesting-preview')).toContainText('4 vests will be recorded');
    await grantForm.getByRole('button', { name: 'Add grant' }).click();
    await expect(grantForm).toHaveCount(0, { timeout: 15_000 });

    const panel = page.getByTestId('employee-options-panel');
    await expect(panel).toContainText(name);
    await expect(panel.getByTestId('count-granted')).toHaveText('100');
    await expect(panel.getByTestId('count-vested')).toHaveText('50');
    await expect(panel.getByTestId('count-unvested')).toHaveText('50');

    // Exercise and hold 10 at a market price of 60.
    await panel.getByRole('button', { name: 'Exercise', exact: true }).click();
    const exerciseForm = page.getByRole('dialog', { name: 'Exercise employee options' });
    await expect(exerciseForm).toBeVisible();
    await exerciseForm.getByLabel('Options to exercise').fill('10');
    await exerciseForm.getByLabel('Market price').fill('60');
    await exerciseForm.getByRole('button', { name: 'Exercise', exact: true }).click();
    await expect(exerciseForm).toHaveCount(0, { timeout: 15_000 });

    await expect(panel.getByTestId('count-exercised')).toHaveText('10');
    await expect(panel.getByTestId('count-outstanding')).toHaveText('90');
    await expect(panel.getByTestId('count-vestedOutstanding')).toHaveText('40');

    // The shares are held at the market price (NSO): 10 at 60.
    const holdings = await api.get<HoldingRow[]>(`/holdings?accountId=${pair.brokerageAccount.id}`);
    const shares = holdings.find((h) => h.securityId === stock.id);
    expect(Number(shares?.quantity)).toBe(10);
    expect(Number(shares?.averageCost)).toBeCloseTo(60, 4);

    await page.reload();
    await expect(page.getByTestId('employee-options-panel').getByTestId('count-exercised')).toHaveText('10');
  });
});
