import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, act, within } from '@testing-library/react';
import { render } from '@/test/render';
import { nativeSelectOf } from '@/test/icon-select';
import { SplitEditor, toCreateSplitData, type SplitRow } from './SplitEditor';
import { investmentsApi } from '@/lib/investments';
import type { Security } from '@/types/investment';

vi.mock('@/lib/investments', () => ({ investmentsApi: { getSecurities: vi.fn() } }));

const mockGetRateForDate = vi.fn();
vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: { getRateForDate: (...args: unknown[]) => mockGetRateForDate(...args) },
}));

const securities = [
  { id: 'sec-1', symbol: 'VWCE', name: 'All World', currencyCode: 'CAD', isActive: true },
  { id: 'sec-usd', symbol: 'VTI', name: 'Total Market', currencyCode: 'USD', isActive: true },
  { id: 'sec-old', symbol: 'GONE', name: 'Delisted', currencyCode: 'CAD', isActive: false },
] as Security[];

const account = (over: Record<string, unknown>) => ({
  isClosed: false,
  accountType: 'INVESTMENT',
  accountSubType: null,
  linkedAccountId: null,
  isFavourite: false,
  favouriteSortOrder: 0,
  currencyCode: 'CAD',
  ...over,
});
const accounts = [
  account({ id: 'acc-bank', name: 'Bank', accountType: 'CHEQUING' }),
  account({ id: 'acc-cash', name: 'Broker One Cash', accountSubType: 'INVESTMENT_CASH', linkedAccountId: 'brk-1' }),
  account({ id: 'brk-1', name: 'Broker One', accountSubType: 'INVESTMENT_BROKERAGE' }),
  account({ id: 'brk-usd', name: 'Broker Two', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD' }),
  account({ id: 'brk-closed', name: 'Broker Closed', accountSubType: 'INVESTMENT_BROKERAGE', isClosed: true }),
] as never[];

const rows = (first: Partial<SplitRow>): SplitRow[] => [
  { id: 'a', splitType: 'category', amount: -125, memo: '', ...first },
  { id: 'b', splitType: 'category', amount: -375, memo: '' },
];

let held: SplitRow[];

function Host({ initial, sourceAccountId }: { initial: SplitRow[]; sourceAccountId: string }) {
  const [splits, setSplits] = useState(initial);
  return (
    <SplitEditor
      splits={splits}
      onChange={(next) => {
        held = next;
        setSplits(next);
      }}
      categories={[]}
      accounts={accounts}
      sourceAccountId={sourceAccountId}
      transactionAmount={-500}
      currencyCode="CAD"
      transactionDate="2026-03-02"
    />
  );
}

/** The first line of the desktop table; jsdom draws the phone cards as well. */
const firstLine = () => within(screen.getAllByRole('row')[1]);
const change = async (element: HTMLElement, value: string) => {
  await act(async () => {
    fireEvent.change(element, { target: { value } });
  });
};
/** The form select behind the brokerage picker (`AccountSelect`). */
const brokerage = () => nativeSelectOf(firstLine().getByLabelText('Brokerage Account'));
const amountField = () => {
  const cells = screen.getAllByRole('row')[1].querySelectorAll('td');
  return cells[2].querySelector('input') as HTMLInputElement;
};
const renderHost = async (initial: SplitRow[], sourceAccountId = 'acc-bank') => {
  held = initial;
  await act(async () => {
    render(<Host initial={initial} sourceAccountId={sourceAccountId} />);
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetRateForDate.mockResolvedValue(null);
  (investmentsApi.getSecurities as ReturnType<typeof vi.fn>).mockResolvedValue(securities);
});

describe('SplitEditor: a Brokerage line', () => {
  it('turns a line of a bank account into a purchase of what its amount buys', async () => {
    await renderHost(rows({}));
    await change(firstLine().getAllByRole('combobox')[0], 'investment');
    await change(brokerage(), 'brk-1');
    await change(firstLine().getByLabelText('Security'), 'sec-1');
    await change(firstLine().getByPlaceholderText('Price'), '40');

    expect(held[0].amount).toBe(-125);
    expect(toCreateSplitData(held)[0]).toMatchObject({
      splitKind: 'investment',
      amount: -125,
      investment: {
        action: 'BUY',
        brokerageAccountId: 'brk-1',
        securityId: 'sec-1',
        quantity: 3.125,
        price: 40,
        exchangeRate: 1,
      },
    });

    // Another amount buys another number of shares at the same price ...
    await change(amountField(), '-200');
    expect(held[0]).toMatchObject({ amount: -200, investment: { quantity: 5, price: 40 } });
    // ... and entered shares make the amount.
    await change(firstLine().getByPlaceholderText('Quantity'), '2');
    expect(held[0]).toMatchObject({ amount: -80, investment: { quantity: 2 } });
  });

  it('asks which brokerage on a bank account, and prefills the linked one on a cash account', async () => {
    const line = rows({ splitType: 'investment', investment: { action: 'BUY' } });
    await renderHost(line);
    expect(brokerage()).toHaveValue('');
    expect([...brokerage().options].map((option) => option.value)).toEqual(['', 'brk-1', 'brk-usd']);
  });

  it('stores nothing for the linked brokerage and the id for another', async () => {
    await renderHost(rows({ splitType: 'investment', investment: { action: 'BUY' } }), 'acc-cash');
    expect(brokerage()).toHaveValue('brk-1');
    await change(brokerage(), 'brk-usd');
    expect(held[0].investment?.brokerageAccountId).toBe('brk-usd');
    await change(brokerage(), 'brk-1');
    expect(held[0].investment?.brokerageAccountId).toBeUndefined();
  });

  it('keeps a closed brokerage and a deactivated security listed on the line that names them', async () => {
    await renderHost(
      rows({
        splitType: 'investment',
        investment: { action: 'BUY', brokerageAccountId: 'brk-closed', securityId: 'sec-old' },
      }),
    );
    expect(brokerage()).toHaveValue('brk-closed');
    expect(firstLine().getByLabelText('Security')).toHaveValue('sec-old');
  });

  it("converts a line without a security from its brokerage account's currency", async () => {
    mockGetRateForDate.mockResolvedValue(1.25);
    await renderHost(
      rows({
        splitType: 'investment',
        amount: 0,
        investment: { action: 'INTEREST', brokerageAccountId: 'brk-1', price: 10, exchangeRate: 1 },
      }),
    );
    expect(mockGetRateForDate).not.toHaveBeenCalled();
    await change(brokerage(), 'brk-usd');
    expect(mockGetRateForDate).toHaveBeenCalledWith('USD', 'CAD', '2026-03-02');
    expect(held[0]).toMatchObject({ amount: 12.5, investment: { exchangeRate: 1.25 } });
  });

  it('works the shares out from the amount once the rate for the date arrives', async () => {
    mockGetRateForDate.mockResolvedValue(1.25);
    await renderHost(
      rows({
        splitType: 'investment',
        amountHeld: 'stated',
        investment: { action: 'BUY', brokerageAccountId: 'brk-1', price: 40 },
      }),
    );
    await change(firstLine().getByLabelText('Security'), 'sec-usd');
    // 125 CAD at 1.25 is 100 USD: 2.5 shares at 40.
    expect(held[0]).toMatchObject({ amount: -125, investment: { quantity: 2.5, exchangeRate: 1.25 } });
  });

  it("takes an other expense from its own field and locks the line's amount", async () => {
    await renderHost(
      rows({ splitType: 'investment', investment: { action: 'BUY', brokerageAccountId: 'brk-1' } }),
    );
    await change(firstLine().getByLabelText('Investment action'), 'MISC_EXPENSE');
    await change(firstLine().getByLabelText('Expense amount'), '12.5');
    expect(held[0]).toMatchObject({ amount: -12.5, investment: { commission: 12.5 } });
    expect(amountField()).toBeDisabled();
  });

  it('distributes the total over the lines that can take it', async () => {
    await renderHost(
      rows({
        splitType: 'investment',
        amount: 0,
        investment: { action: 'BUY', brokerageAccountId: 'brk-1', price: 40, exchangeRate: 1 },
      }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Distribute Evenly' }));
    });
    expect(held.map((row) => row.amount)).toEqual([-250, -250]);
    expect(held[0].investment?.quantity).toBe(6.25);
  });
});
