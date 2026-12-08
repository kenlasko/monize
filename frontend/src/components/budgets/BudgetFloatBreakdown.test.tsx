import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { BudgetFloatBreakdown } from './BudgetFloatBreakdown';
import type { CategoryBreakdown } from '@/types/budget';

const format = (amount: number) => `$${amount.toFixed(2)}`;

const floatLine = (overrides: Partial<CategoryBreakdown> = {}): CategoryBreakdown => ({
  budgetCategoryId: 'bc-float',
  categoryId: null,
  categoryName: 'Float',
  isFloat: true,
  budgeted: 1000,
  spent: 780,
  remaining: 220,
  percentUsed: 78,
  isIncome: false,
  isTransfer: false,
  percentage: null,
  floatBreakdown: [
    { categoryId: 'cat-rest', categoryName: 'Food: Restaurants', spent: 700 },
    { categoryId: null, categoryName: null, spent: 80 },
  ],
  floatSkippedInflows: 0,
  ...overrides,
});

describe('BudgetFloatBreakdown', () => {
  it("lists the server's rows as given, uncategorized named", () => {
    render(<BudgetFloatBreakdown floatLine={floatLine()} formatCurrency={format} />);

    expect(screen.getByText('Where the Float Went')).toBeInTheDocument();
    expect(screen.getByText('Food: Restaurants')).toBeInTheDocument();
    expect(screen.getByText('$700.00')).toBeInTheDocument();
    expect(screen.getByText('Uncategorized')).toBeInTheDocument();
    expect(screen.getByText('$80.00')).toBeInTheDocument();
    expect(screen.queryByText(/left out of the float/)).not.toBeInTheDocument();
  });

  it('says how many uncategorized deposits were left out', () => {
    render(
      <BudgetFloatBreakdown
        floatLine={floatLine({ floatSkippedInflows: 2 })}
        formatCurrency={format}
      />,
    );

    expect(
      screen.getByText(/2 uncategorized deposits were left out of the float/),
    ).toBeInTheDocument();
  });

  it('says so when nothing was counted on the float', () => {
    render(
      <BudgetFloatBreakdown
        floatLine={floatLine({ spent: 0, floatBreakdown: [] })}
        formatCurrency={format}
      />,
    );

    expect(
      screen.getByText('Nothing has been counted against the float this period.'),
    ).toBeInTheDocument();
  });

  it('shows a category with a row that had no rate as unknown, never as its known part', () => {
    render(
      <BudgetFloatBreakdown
        floatLine={floatLine({
          valuationComplete: false,
          floatBreakdown: [
            { categoryId: 'cat-rest', categoryName: 'Restaurants', spent: 80 },
            {
              categoryId: 'cat-cloth',
              categoryName: 'Clothing',
              spent: null,
              knownSpent: 0,
              missingRatePairs: ['JPY->CAD'],
            },
          ],
        })}
        formatCurrency={format}
      />,
    );

    const clothing = screen.getByText('Clothing').closest('tr')!;
    expect(clothing.querySelector('[data-testid="unknown-amount"]')).not.toBeNull();
    expect(clothing).not.toHaveTextContent('$0.00');
    expect(screen.getByText('$80.00')).toBeInTheDocument();
  });

  it('renders nothing without a float line', () => {
    const { container } = render(
      <BudgetFloatBreakdown floatLine={undefined} formatCurrency={format} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('opens a row, uncategorized as null, by click and by keyboard', () => {
    const onCategoryClick = vi.fn();
    render(
      <BudgetFloatBreakdown
        floatLine={floatLine()}
        formatCurrency={format}
        onCategoryClick={onCategoryClick}
      />,
    );

    fireEvent.click(screen.getByText('Food: Restaurants'));
    expect(onCategoryClick).toHaveBeenLastCalledWith('cat-rest');
    fireEvent.keyDown(screen.getByText('Uncategorized').closest('tr')!, { key: 'Enter' });
    expect(onCategoryClick).toHaveBeenLastCalledWith(null);
  });
});
