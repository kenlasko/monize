import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, act, within } from '@/test/render';
import { InvestmentChargesEditor } from './InvestmentChargesEditor';
import {
  newChargeLine,
  withRemainderLine,
  type ChargeLineDraft,
} from '@/lib/investment-charges';
import type { Category } from '@/types/category';

vi.mock('@/hooks/useNumberFormat', async (importOriginal) => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  const actual = await importOriginal<typeof import('@/hooks/useNumberFormat')>();
  return {
    ...actual,
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
    }),
  };
});

const category = (id: string, name: string, categoryType: Category['categoryType']): Category =>
  ({ id, name, parentId: null, categoryType, icon: null, color: null }) as Category;

const categories = [
  category('cat-fees', 'Brokerage Fees', 'expense'),
  category('cat-wht', 'Withholding Tax', 'expense'),
  category('cat-div', 'Dividends', 'income'),
  category('cat-xfer', 'Savings Transfer', 'transfer'),
];

/** The editor with its lines held as the form holds them, so each edit lands. */
function Harness({
  initial = [],
  onLines,
  onCreateCategory,
}: {
  initial?: ChargeLineDraft[];
  onLines?: (lines: ChargeLineDraft[]) => void;
  onCreateCategory?: (name: string) => Promise<Category | null>;
}) {
  const [lines, setLines] = useState(initial);
  return (
    <InvestmentChargesEditor
      lines={lines}
      onChange={(next) => {
        setLines(next);
        onLines?.(next);
      }}
      categories={categories}
      onCreateCategory={onCreateCategory}
      currencyCode="CAD"
    />
  );
}

// jsdom draws the phone cards and the desktop table both; the table is read.
const table = () => within(screen.getByTestId('charges-table'));
const amountInputs = () => table().queryAllByLabelText(/^Amount of fee or tax/) as HTMLInputElement[];
const addLine = async () => {
  await act(async () => {
    fireEvent.click(table().getByRole('button', { name: 'Add Fee or Tax' }));
  });
};
const setAmount = async (n: number, value: string) => {
  await act(async () => {
    fireEvent.change(table().getByLabelText(`Amount of fee or tax ${n}`), { target: { value } });
  });
};

describe('InvestmentChargesEditor', () => {
  it('starts with no lines, only the Add row, and no totals', () => {
    render(<Harness />);
    expect(screen.getByText('Fees and Taxes')).toBeInTheDocument();
    expect(amountInputs()).toHaveLength(0);
    expect(table().getByRole('button', { name: 'Add Fee or Tax' })).toBeInTheDocument();
    expect(table().queryByTestId('charges-totals')).not.toBeInTheDocument();
  });

  it('adds a fee line, changes its kind to a tax, and removes it', async () => {
    const onLines = vi.fn();
    render(<Harness onLines={onLines} />);

    await addLine();
    expect(amountInputs()).toHaveLength(1);
    expect(table().getByLabelText('Type of fee or tax 1')).toHaveValue('FEE');

    await act(async () => {
      fireEvent.change(table().getByLabelText('Type of fee or tax 1'), { target: { value: 'TAX' } });
    });
    expect(onLines.mock.calls.at(-1)![0][0].kind).toBe('TAX');

    await act(async () => {
      fireEvent.click(table().getByRole('button', { name: 'Remove fee or tax 1' }));
    });
    expect(amountInputs()).toHaveLength(0);
    expect(onLines.mock.calls.at(-1)![0]).toEqual([]);
  });

  it('words the remove tooltip as "Delete fee/tax" while the button keeps a numbered name', async () => {
    render(<Harness />);
    await addLine();

    const button = table().getByRole('button', { name: 'Remove fee or tax 1' });
    expect(button).toHaveAttribute('title', 'Delete fee/tax');
  });

  it('totals the fees, the taxes and every charge', async () => {
    render(<Harness />);
    await addLine();
    await setAmount(1, '4.95');
    await addLine();
    await setAmount(2, '0.35');
    await addLine();
    await act(async () => {
      fireEvent.change(table().getByLabelText('Type of fee or tax 3'), { target: { value: 'TAX' } });
    });
    await setAmount(3, '15');

    const totals = within(table().getByTestId('charges-totals'));
    expect(totals.getByText('Fees: $5.30')).toBeInTheDocument();
    expect(totals.getByText('Taxes: $15.00')).toBeInTheDocument();
    expect(totals.getByText('Total charges: $20.30')).toBeInTheDocument();
  });

  it('offers only Expense categories, and keeps the chosen one on its line', async () => {
    const onLines = vi.fn();
    render(<Harness onLines={onLines} />);
    await addLine();

    const picker = table().getByLabelText('Category of fee or tax 1');
    await act(async () => {
      fireEvent.click(picker);
    });
    expect(screen.getByText('Brokerage Fees')).toBeInTheDocument();
    expect(screen.getByText('Withholding Tax')).toBeInTheDocument();
    expect(screen.queryByText('Dividends')).not.toBeInTheDocument();
    expect(screen.queryByText('Savings Transfer')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('Withholding Tax'));
    });
    expect(onLines.mock.calls.at(-1)![0][0].categoryId).toBe('cat-wht');
  });

  it('creates a category from typed text and puts it on the line that asked', async () => {
    const created = category('cat-new', 'Stamp Duty', 'expense');
    const onCreateCategory = vi.fn().mockResolvedValue(created);
    const onLines = vi.fn();
    render(<Harness onLines={onLines} onCreateCategory={onCreateCategory} />);
    await addLine();
    await addLine();

    await act(async () => {
      fireEvent.change(table().getByLabelText('Category of fee or tax 2'), {
        target: { value: 'Stamp Duty' },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Create "Stamp Duty"'));
    });

    expect(onCreateCategory).toHaveBeenCalledWith('Stamp Duty');
    const lines = onLines.mock.calls.at(-1)![0] as ChargeLineDraft[];
    expect(lines.map((l) => l.categoryId)).toEqual([null, 'cat-new']);
  });

  it('names the form\'s remainder line, and moves the remainder onto a line the person picks', async () => {
    const onLines = vi.fn();
    const initial = withRemainderLine([{ ...newChargeLine('TAX', 3) }], 2);
    render(<Harness initial={initial} onLines={onLines} />);

    expect(table().getByText(/do not account for/)).toBeInTheDocument();
    const [onPersonLine, onRemainderLine] = table().getAllByRole('button', {
      name: /remainder of the total to this line|No part of the total/,
    });
    expect(onRemainderLine).toBeDisabled();

    await act(async () => {
      fireEvent.click(onPersonLine);
    });
    const lines = onLines.mock.calls.at(-1)![0] as ChargeLineDraft[];
    expect(lines.map((l) => [l.kind, l.amount, l.auto])).toEqual([['TAX', 5, false]]);
  });

  it('makes the remainder line the person\'s own once they edit it', async () => {
    const onLines = vi.fn();
    render(<Harness initial={withRemainderLine([], 2)} onLines={onLines} />);
    await setAmount(1, '2.5');
    expect(onLines.mock.calls.at(-1)![0][0]).toMatchObject({ amount: 2.5, auto: false });
  });

  it('stops adding at twenty lines, the most a transaction holds', () => {
    const twenty = Array.from({ length: 20 }, () => newChargeLine('FEE', 1));
    render(<Harness initial={twenty} />);
    expect(table().getByRole('button', { name: 'Add Fee or Tax' })).toBeDisabled();
  });

  it('draws a card per line below md with the same controls', async () => {
    render(<Harness initial={[newChargeLine('TAX', 1.5)]} />);
    const cards = within(screen.getByTestId('charges-cards'));
    expect(cards.getByText('Fee or tax 1')).toBeInTheDocument();
    expect(cards.getByLabelText('Type of fee or tax 1')).toHaveValue('TAX');
    expect(cards.getByLabelText('Memo of fee or tax 1')).toBeInTheDocument();
    expect(cards.getByRole('button', { name: 'Add Fee or Tax' })).toBeInTheDocument();
  });

  it('stacked, as a split line draws it: cards at every width, no table, and no remainder to take', () => {
    render(
      <InvestmentChargesEditor
        lines={[newChargeLine('TAX', 1.5)]}
        onChange={vi.fn()}
        categories={categories}
        currencyCode="USD"
        stacked
        offersRemainder={false}
      />,
    );
    expect(screen.queryByTestId('charges-table')).not.toBeInTheDocument();
    const cards = screen.getByTestId('charges-cards');
    expect(cards.className).not.toContain('md:hidden');
    expect(within(cards).getByLabelText('Type of fee or tax 1')).toHaveValue('TAX');
    expect(
      within(cards).queryByRole('button', {
        name: /remainder of the total to this line|No part of the total/,
      }),
    ).not.toBeInTheDocument();
    expect(within(cards).getByRole('button', { name: 'Remove fee or tax 1' })).toBeInTheDocument();
  });
});
