import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { BudgetCategoryRow } from './BudgetCategoryRow';
import type { CategoryBreakdown } from '@/types/budget';

const mockFormat = (amount: number) => `$${amount.toFixed(2)}`;

const baseCategory: CategoryBreakdown = {
  budgetCategoryId: 'bc-1',
  categoryId: 'cat-1',
  categoryName: 'Groceries',
  budgeted: 600,
  spent: 420,
  remaining: 180,
  percentUsed: 70,
  isIncome: false,
  isTransfer: false,
  percentage: null,
};

describe('BudgetCategoryRow', () => {
  it('renders category name and amounts', () => {
    render(
      <BudgetCategoryRow category={baseCategory} formatCurrency={mockFormat} />,
    );

    expect(screen.getByText('Groceries')).toBeInTheDocument();
    expect(screen.getByText('$420.00')).toBeInTheDocument();
    expect(screen.getByText('$600.00')).toBeInTheDocument();
    expect(screen.getByText('70%')).toBeInTheDocument();
  });

  it('marks a line that includes its subcategories (issue #2910)', () => {
    const { rerender } = render(
      <BudgetCategoryRow category={{ ...baseCategory, includeSubcategories: true }} formatCurrency={mockFormat} />,
    );
    expect(screen.getByText('Incl. subcategories')).toBeInTheDocument();

    rerender(<BudgetCategoryRow category={baseCategory} formatCurrency={mockFormat} />);
    expect(screen.queryByText('Incl. subcategories')).not.toBeInTheDocument();
  });

  it('shows negative spending and the full amount left after a net refund', () => {
    const category = {
      ...baseCategory, budgeted: 100, spent: -50, remaining: 150, percentUsed: -50,
    };

    render(<BudgetCategoryRow category={category} formatCurrency={mockFormat} />);

    expect(screen.getByText(mockFormat(-50))).toBeInTheDocument();
    expect(screen.getByText('-50%')).toBeInTheDocument();
    expect(screen.getByText('$150.00 left')).toBeInTheDocument();
  });

  it("discloses the trading charges inside the line's spent (INV-CHARGE-006)", () => {
    const { rerender } = render(
      <BudgetCategoryRow category={{ ...baseCategory, tradingCharges: 25.25 }} formatCurrency={mockFormat} />,
    );
    expect(screen.getByTestId('trading-charges-note')).toHaveTextContent(
      'Of this, $25.25 is investment trading fees and taxes',
    );
    rerender(<BudgetCategoryRow category={{ ...baseCategory, tradingCharges: 0 }} formatCurrency={mockFormat} />);
    expect(screen.queryByTestId('trading-charges-note')).not.toBeInTheDocument();
  });

  it('shows remaining amount', () => {
    render(
      <BudgetCategoryRow category={baseCategory} formatCurrency={mockFormat} />,
    );

    expect(screen.getByText('$180.00 left')).toBeInTheDocument();
  });

  it('shows over budget text when over', () => {
    const overCategory: CategoryBreakdown = {
      ...baseCategory,
      spent: 700,
      remaining: -100,
      percentUsed: 116.67,
    };

    render(
      <BudgetCategoryRow category={overCategory} formatCurrency={mockFormat} />,
    );

    expect(screen.getByText('$100.00 over')).toBeInTheDocument();
    expect(screen.getByText('117%')).toBeInTheDocument();
  });

  it.each([-100, 0])('shows the deficit without a pace or percentage for funding of %s', (budgeted) => {
    const category = { ...baseCategory, budgeted, spent: 120, remaining: budgeted - 120, percentUsed: 0 };
    render(<BudgetCategoryRow category={category} formatCurrency={mockFormat} pacePercent={60} />);

    expect(screen.getByText(mockFormat(120))).toHaveClass('text-red-600');
    expect(screen.getByText(`${mockFormat(120 - budgeted)} over`)).toBeInTheDocument();
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
    expect(screen.queryByText(/pace/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('shows flex group badge when provided', () => {
    render(
      <BudgetCategoryRow
        category={baseCategory}
        formatCurrency={mockFormat}
        flexGroup="Fun Money"
      />,
    );

    expect(screen.getByText('Fun Money')).toBeInTheDocument();
  });

  it('does not show flex group badge when null', () => {
    render(
      <BudgetCategoryRow
        category={baseCategory}
        formatCurrency={mockFormat}
        flexGroup={null}
      />,
    );

    expect(screen.queryByText('Fun Money')).not.toBeInTheDocument();
  });

  it('shows rollover type when not NONE', () => {
    render(
      <BudgetCategoryRow
        category={baseCategory}
        formatCurrency={mockFormat}
        rolloverType="MONTHLY"
      />,
    );

    expect(screen.getByText('Rollover: monthly')).toBeInTheDocument();
  });

  it('hides rollover type when NONE', () => {
    render(
      <BudgetCategoryRow
        category={baseCategory}
        formatCurrency={mockFormat}
        rolloverType="NONE"
      />,
    );

    expect(screen.queryByText(/Rollover/)).not.toBeInTheDocument();
  });

  it('shows pace label when pacePercent is provided', () => {
    render(
      <BudgetCategoryRow
        category={{ ...baseCategory, percentUsed: 80 }}
        formatCurrency={mockFormat}
        pacePercent={60}
      />,
    );

    expect(screen.getByText('Over pace')).toBeInTheDocument();
  });

  it('shows on pace when close to expected', () => {
    render(
      <BudgetCategoryRow
        category={{ ...baseCategory, percentUsed: 58 }}
        formatCurrency={mockFormat}
        pacePercent={60}
      />,
    );

    expect(screen.getByText('On pace')).toBeInTheDocument();
  });

  it('shows under pace when spending is lower', () => {
    render(
      <BudgetCategoryRow
        category={{ ...baseCategory, percentUsed: 40 }}
        formatCurrency={mockFormat}
        pacePercent={60}
      />,
    );

    expect(screen.getByText('Under pace')).toBeInTheDocument();
  });

  it('calls onClick when clicked', () => {
    const handleClick = vi.fn();
    render(
      <BudgetCategoryRow
        category={baseCategory}
        formatCurrency={mockFormat}
        onClick={handleClick}
      />,
    );

    fireEvent.click(screen.getByRole('button'));
    expect(handleClick).toHaveBeenCalledTimes(1);
  });

  it('renders progress bar', () => {
    render(
      <BudgetCategoryRow category={baseCategory} formatCurrency={mockFormat} />,
    );

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows percentage badge for income-linked budget categories', () => {
    const incomeLinkedCategory: CategoryBreakdown = {
      ...baseCategory,
      percentage: 30,
      budgeted: 1500,
    };

    render(
      <BudgetCategoryRow category={incomeLinkedCategory} formatCurrency={mockFormat} />,
    );

    expect(screen.getByText('(30%)')).toBeInTheDocument();
    expect(screen.getByText('$1500.00')).toBeInTheDocument();
  });

  it('does not show percentage badge for non-income-linked categories', () => {
    render(
      <BudgetCategoryRow category={baseCategory} formatCurrency={mockFormat} />,
    );

    expect(screen.queryByText(/\(\d+%\)/)).not.toBeInTheDocument();
  });
});
