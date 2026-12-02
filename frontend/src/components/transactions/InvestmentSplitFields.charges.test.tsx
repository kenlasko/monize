import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, act, within } from '@testing-library/react';
import { render } from '@/test/render';
import { InvestmentSplitFields } from './InvestmentSplitFields';
import { investmentsApi } from '@/lib/investments';
import { newChargeLine, type ChargeLineDraft } from '@/lib/investment-charges';
import type { Category } from '@/types/category';
import type { Security } from '@/types/investment';
import type { InvestmentSplitDetails } from '@/types/transaction';
import type { LoadedInvestmentLine } from './split-rows';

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
  { id: 'sec-1', symbol: 'GEV', name: 'GE Vernova', currencyCode: 'USD', isActive: true } as Security,
];

const category = (id: string, name: string, categoryType: Category['categoryType']): Category =>
  ({ id, name, parentId: null, categoryType, icon: null, color: null }) as Category;

const categories = [
  category('cat-fees', 'Brokerage Fees', 'expense'),
  category('cat-wht', 'Withholding Tax', 'expense'),
  category('cat-div', 'Dividends', 'income'),
];

/**
 * Holds the line the way `SplitEditor` does: the emitted payload comes back as
 * `value` and the emitted fees and taxes as `chargeLines`.
 */
function Harness({
  initial,
  initialLines = [],
  onChange,
  loadedInvestment,
}: {
  initial: InvestmentSplitDetails;
  initialLines?: ChargeLineDraft[];
  onChange: (...args: any[]) => void;
  loadedInvestment?: LoadedInvestmentLine;
}) {
  const [value, setValue] = useState(initial);
  const [lines, setLines] = useState(initialLines);
  return (
    <InvestmentSplitFields
      value={value}
      currencyCode="USD"
      transactionDate="2026-03-02"
      chargeLines={lines}
      categories={categories}
      loadedInvestment={loadedInvestment}
      onChange={(next, amount, meta) => {
        setValue(next);
        if (meta.chargeLines) setLines(meta.chargeLines);
        onChange(next, amount, meta);
      }}
    />
  );
}

async function renderHarness(props: Parameters<typeof Harness>[0]) {
  await act(async () => {
    render(<Harness {...props} />);
  });
}

const cards = () => within(screen.getByTestId('charges-cards'));
const addLine = async () => {
  await act(async () => {
    fireEvent.click(cards().getByRole('button', { name: 'Add Fee or Tax' }));
  });
};
const setLine = async (n: number, kind: 'FEE' | 'TAX', amount: string) => {
  await act(async () => {
    fireEvent.change(cards().getByLabelText(`Type of fee or tax ${n}`), {
      target: { value: kind },
    });
  });
  await act(async () => {
    fireEvent.change(cards().getByLabelText(`Amount of fee or tax ${n}`), {
      target: { value: amount },
    });
  });
};
const lastCall = (onChange: ReturnType<typeof vi.fn>) =>
  onChange.mock.calls[onChange.mock.calls.length - 1] as [
    InvestmentSplitDetails,
    number,
    { chargeLines?: ChargeLineDraft[] },
  ];

beforeEach(() => {
  vi.clearAllMocks();
  (investmentsApi.getSecurities as ReturnType<typeof vi.fn>).mockResolvedValue(securities);
});

describe('InvestmentSplitFields with charge lines (investment charges phase 5)', () => {
  it('a BUY with two lines: the editor replaces the commission field and the amount is the price plus their sum', async () => {
    const onChange = vi.fn();
    await renderHarness({
      initial: { action: 'BUY', securityId: 'sec-1', quantity: 10, price: 500, exchangeRate: 1 },
      onChange,
    });

    expect(screen.queryByPlaceholderText('Commission')).not.toBeInTheDocument();
    expect(screen.getByText('Fees and Taxes')).toBeInTheDocument();
    // A trade takes no income category.
    expect(screen.queryByLabelText('Income Category')).not.toBeInTheDocument();

    await addLine();
    await setLine(1, 'FEE', '4.95');
    await addLine();
    await setLine(2, 'TAX', '15');

    const [next, amount, meta] = lastCall(onChange);
    expect(amount).toBe(-5019.95);
    expect(next.commission).toBe(19.95);
    expect(meta.chargeLines?.map((l) => [l.kind, l.amount])).toEqual([
      ['FEE', 4.95],
      ['TAX', 15],
    ]);
    // A split line has no typed total, so it offers no remainder to take.
    expect(
      cards().queryByRole('button', { name: /remainder of the total|No part of the total/ }),
    ).not.toBeInTheDocument();
  });

  it('a dividend with a tax: the amount field is the gross, the line deposits the net, and the income category is offered', async () => {
    const onChange = vi.fn();
    await renderHarness({
      initial: { action: 'DIVIDEND', securityId: 'sec-1', price: 10, exchangeRate: 1 },
      onChange,
    });

    expect(screen.getByLabelText('Gross amount')).toBeInTheDocument();
    await addLine();
    await setLine(1, 'TAX', '1.5');
    expect(lastCall(onChange)[1]).toBe(8.5);

    // Only the Income categories.
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Income Category'));
    });
    expect(screen.getByText('Dividends')).toBeInTheDocument();
    expect(screen.queryByText('Withholding Tax')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByText('Dividends'));
    });
    const [next, amount] = lastCall(onChange);
    expect(next.incomeCategoryId).toBe('cat-div');
    expect(amount).toBe(8.5);
  });

  it('names a stored income category before the list has it', async () => {
    await renderHarness({
      initial: {
        action: 'DIVIDEND',
        securityId: 'sec-1',
        price: 10,
        exchangeRate: 1,
        incomeCategoryId: 'cat-gone',
      },
      onChange: vi.fn(),
      loadedInvestment: {
        action: 'DIVIDEND',
        securityId: 'sec-1',
        commission: 0,
        lines: [],
        incomeCategoryId: 'cat-gone',
        incomeCategoryName: 'Foreign dividends',
        sharesCarryKey: false,
      },
    });
    expect(screen.getByLabelText('Income Category')).toHaveValue('Foreign dividends');
  });

  it('moving a dividend to a BUY keeps its lines and gives up its income category', async () => {
    const onChange = vi.fn();
    await renderHarness({
      initial: {
        action: 'DIVIDEND',
        securityId: 'sec-1',
        price: 10,
        commission: 1.5,
        exchangeRate: 1,
        incomeCategoryId: 'cat-div',
      },
      initialLines: [newChargeLine('TAX', 1.5)],
      onChange,
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Investment action'), {
        target: { value: 'BUY' },
      });
    });

    const [next, , meta] = lastCall(onChange);
    expect(next.action).toBe('BUY');
    expect(next.incomeCategoryId).toBeUndefined();
    expect(next.commission).toBe(1.5);
    expect(meta.chargeLines?.map((l) => [l.kind, l.amount])).toEqual([['TAX', 1.5]]);
  });

  it('a host that edits no lines keeps the one commission field and emits no lines', async () => {
    const onChange = vi.fn();
    await act(async () => {
      render(
        <InvestmentSplitFields
          value={{ action: 'BUY', securityId: 'sec-1', quantity: 1, price: 10, exchangeRate: 1 }}
          onChange={onChange}
          currencyCode="USD"
        />,
      );
    });
    expect(screen.getByPlaceholderText('Commission')).toBeInTheDocument();
    expect(screen.queryByText('Fees and Taxes')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Quantity'), { target: { value: '2' } });
    });
    expect(lastCall(onChange)[2].chargeLines).toBeUndefined();
  });

  it('a stored line whose lines are as loaded works its amount out from the stored commission, the one a save resends', async () => {
    // A commission the lines do not sum to (a row a previous release wrote):
    // the amount must agree with what the save sends, or the server refuses it.
    const loadedLines = [newChargeLine('TAX', 9)];
    const onChange = vi.fn();
    await renderHarness({
      initial: { action: 'DIVIDEND', securityId: 'sec-1', price: 100, commission: 10, exchangeRate: 1 },
      initialLines: loadedLines,
      loadedInvestment: {
        action: 'DIVIDEND',
        securityId: 'sec-1',
        commission: 10,
        lines: loadedLines,
        incomeCategoryId: null,
        incomeCategoryName: null,
        sharesCarryKey: false,
      },
      onChange,
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Gross amount'), { target: { value: '120' } });
    });
    expect(lastCall(onChange)[0].commission).toBe(10);
    expect(lastCall(onChange)[1]).toBe(110);

    // Restated, the lines are what the save sends, and what the amount nets.
    await act(async () => {
      fireEvent.change(cards().getByLabelText('Amount of fee or tax 1'), { target: { value: '8' } });
    });
    expect(lastCall(onChange)[0].commission).toBe(8);
    expect(lastCall(onChange)[1]).toBe(112);
  });
});
