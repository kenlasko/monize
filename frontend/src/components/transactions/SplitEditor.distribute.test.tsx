import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, act } from '@/test/render';
import { SplitEditor, SplitRow } from './SplitEditor';
import { clearCurrencyDecimals } from '@/lib/currency-decimals';

// The real `@/lib/format` helpers: the defect lived in which places a share is
// rounded at, which a mocked `roundMoney` / `roundToDecimals` cannot see.

vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: { getRateForDate: vi.fn().mockResolvedValue(null) },
}));

// jsdom does not implement scrollIntoView
Element.prototype.scrollIntoView = vi.fn();

const categories = [
  { id: 'cat-1', name: 'Groceries', parentId: null, categoryType: 'expense' as const },
  { id: 'cat-2', name: 'Household', parentId: null, categoryType: 'expense' as const },
] as never[];

const onChangeSpy = vi.fn();

function Harness({
  currencyCode,
  initial,
  transactionAmount,
}: {
  currencyCode: string;
  initial: SplitRow[];
  transactionAmount: number;
}) {
  const [splits, setSplits] = useState(initial);
  return (
    <SplitEditor
      splits={splits}
      onChange={(next) => {
        onChangeSpy(next);
        setSplits(next);
      }}
      categories={categories}
      transactionAmount={transactionAmount}
      currencyCode={currencyCode}
      transactionDate="2026-12-18"
    />
  );
}

const line = (id: string, amount: number): SplitRow => ({
  id,
  splitType: 'category',
  categoryId: id === 'a' ? 'cat-1' : 'cat-2',
  transferAccountId: undefined,
  amount,
  memo: '',
});

const zeroLines = (n: number) =>
  Array.from({ length: n }, (_, i) => line(String.fromCharCode(97 + i), 0));

const storedAmounts = () => (onChangeSpy.mock.calls.at(-1)?.[0] as SplitRow[]).map((s) => s.amount);

const sumOfCents = (amounts: number[]) => amounts.reduce((acc, a) => acc + Math.round(a * 100), 0);

// #3118: Distribute Evenly / Proportionally rounded each share at the four-place
// money precision, so a -99.99 EUR total became -49.995 twice. The lines summed
// exactly (the editor read "Balanced" and the save was accepted), yet every
// surface showed -50.00 + -50.00 against the -99.99 total.
describe('SplitEditor -- distributing allocates in the currency\'s displayed places', () => {
  afterEach(() => {
    act(() => clearCurrencyDecimals());
    onChangeSpy.mockClear();
  });

  it('distributes -99.99 EUR evenly in cents, never -49.995 twice', () => {
    render(<Harness currencyCode="EUR" transactionAmount={-99.99} initial={zeroLines(2)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Distribute Evenly' }));
    const amounts = storedAmounts();
    // 9999 cents over two lines: 4999 each, the leftover cent on the first.
    expect(amounts).toEqual([-50, -49.99]);
    expect(sumOfCents(amounts)).toBe(-9999);
    expect(screen.getAllByText('Balanced').length).toBeGreaterThan(0);
  });

  it('distributes -100 USD across three lines as -33.34, -33.33, -33.33', () => {
    render(<Harness currencyCode="USD" transactionAmount={-100} initial={zeroLines(3)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Distribute Evenly' }));
    expect(storedAmounts()).toEqual([-33.34, -33.33, -33.33]);
  });

  it('distributes a JPY total evenly in whole yen', () => {
    render(<Harness currencyCode="JPY" transactionAmount={-1000} initial={zeroLines(3)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Distribute Evenly' }));
    expect(storedAmounts()).toEqual([-334, -333, -333]);
  });

  // Rounding every share to the unit and leaving the remainder on the last
  // line drifted with more lines: -0.02 over four came out -0.01, -0.01,
  // -0.01, +0.01 (an income line in an expense), -1000 JPY over six as five
  // lines of -167 and one of -165.
  describe.each(['Distribute Evenly', 'Distribute Proportionally'])('%s', (button) => {
    it('never gives a line the opposite sign: -0.02 EUR over four lines', () => {
      render(<Harness currencyCode="EUR" transactionAmount={-0.02} initial={zeroLines(4)} />);
      fireEvent.click(screen.getByRole('button', { name: button }));
      const amounts = storedAmounts();
      expect(amounts).toEqual([-0.01, -0.01, 0, 0]);
      amounts.forEach((amount) => expect(amount).toBeLessThanOrEqual(0));
      expect(sumOfCents(amounts)).toBe(-2);
    });

    it('keeps the lines within one yen of each other: -1000 JPY over six lines', () => {
      render(<Harness currencyCode="JPY" transactionAmount={-1000} initial={zeroLines(6)} />);
      fireEvent.click(screen.getByRole('button', { name: button }));
      const amounts = storedAmounts();
      expect(amounts).toEqual([-167, -167, -167, -167, -166, -166]);
      expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
      expect(amounts.reduce((a, b) => a + b, 0)).toBe(-1000);
    });
  });

  it('distributes a proportional remainder within a cent of each exact share', () => {
    // -1.00 remaining over three equal lines: -0.34, -0.33, -0.33 on top of
    // each, never -0.33, -0.33, -0.34 drifting with more lines.
    render(
      <Harness
        currencyCode="EUR"
        transactionAmount={-31}
        initial={[line('a', -10), line('b', -10), line('c', -10)]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Distribute Proportionally' }));
    expect(storedAmounts()).toEqual([-10.34, -10.33, -10.33]);
  });

  it('falls back to an equal share in cents when every line is zero', () => {
    render(<Harness currencyCode="EUR" transactionAmount={-99.99} initial={zeroLines(2)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Distribute Proportionally' }));
    const amounts = storedAmounts();
    expect(amounts).toEqual([-50, -49.99]);
    expect(sumOfCents(amounts)).toBe(-9999);
  });

  it('distributes a remainder proportionally in cents', () => {
    // The -97 remaining split 1:2 is -32.33 and -64.67, not -32.3333 and -64.6667.
    render(
      <Harness currencyCode="EUR" transactionAmount={-100} initial={[line('a', -1), line('b', -2)]} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Distribute Proportionally' }));
    expect(storedAmounts()).toEqual([-33.33, -66.67]);
  });
});
