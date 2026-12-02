import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, act, within } from '@testing-library/react';
import { render } from '@/test/render';
import { SplitEditor, type SplitRow } from './SplitEditor';
import { investmentsApi } from '@/lib/investments';
import type { Security } from '@/types/investment';

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getSecurities: vi.fn(),
  },
}));

vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getRateForDate: vi.fn().mockResolvedValue(null),
  },
}));

const securities: Security[] = [
  { id: 'sec-1', symbol: 'GEV', name: 'GE Vernova', currencyCode: 'CAD', isActive: true } as Security,
];

const accounts = [
  {
    id: 'acc-cash',
    name: 'Brokerage Cash',
    isClosed: false,
    accountSubType: 'INVESTMENT_CASH',
    isFavourite: false,
    favouriteSortOrder: 0,
    currencyCode: 'CAD',
  },
] as never[];

const dividendLine: SplitRow = {
  id: 'temp-1',
  splitType: 'investment',
  amount: 10,
  memo: '',
  investment: { action: 'DIVIDEND', securityId: 'sec-1', price: 10, commission: 0, exchangeRate: 1 },
};

const renderEditor = async (onChange: (rows: SplitRow[]) => void, investmentCharges: boolean) => {
  await act(async () => {
    render(
      <SplitEditor
        splits={[dividendLine]}
        onChange={onChange}
        categories={[]}
        accounts={accounts}
        sourceAccountId="acc-cash"
        parentAccountSubType="INVESTMENT_CASH"
        transactionAmount={10}
        currencyCode="CAD"
        transactionDate="2026-03-02"
        investmentCharges={investmentCharges}
      />,
    );
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  (investmentsApi.getSecurities as ReturnType<typeof vi.fn>).mockResolvedValue(securities);
});

describe('SplitEditor: an investment line edits its fees and taxes (investment charges phase 5)', () => {
  it('keeps the lines on the row and nets them off a distribution\'s amount', async () => {
    const onChange = vi.fn();
    await renderEditor(onChange, true);

    // jsdom draws the phone cards and the desktop table both; one is enough.
    const editor = within(screen.getAllByTestId('charges-cards')[0]);
    await act(async () => {
      fireEvent.click(editor.getByRole('button', { name: 'Add Fee or Tax' }));
    });
    const added = onChange.mock.calls.at(-1)![0] as SplitRow[];
    expect(added[0].chargeLines).toHaveLength(1);
    await act(async () => {
      fireEvent.change(editor.getByLabelText('Amount of fee or tax 1'), {
        target: { value: '1.5' },
      });
    });

    const [row] = onChange.mock.calls.at(-1)![0] as SplitRow[];
    expect(row.chargeLines?.map((l) => [l.kind, l.amount])).toEqual([['FEE', 1.5]]);
    expect(row.investment?.commission).toBe(1.5);
    expect(row.amount).toBe(8.5);
  });

  it('a surface that edits no lines shows the one commission field instead', async () => {
    await renderEditor(vi.fn(), false);
    expect(screen.queryByTestId('charges-cards')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Income Category')).not.toBeInTheDocument();
  });
});
