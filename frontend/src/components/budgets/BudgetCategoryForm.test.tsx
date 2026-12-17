import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/render';
import { BudgetCategoryForm } from './BudgetCategoryForm';
import type { BudgetBucket, BudgetCategory, BudgetStrategy } from '@/types/budget';

const mockCategory: BudgetCategory = {
  id: 'bc-1',
  budgetId: 'budget-1',
  categoryId: 'cat-1',
  category: { id: 'cat-1', name: 'Groceries', categoryType: 'expense' },
  categoryGroup: null,
  effectiveCategoryGroup: null,
  bucketId: null,
  transferAccountId: null,
  transferAccount: null,
  isTransfer: false,
  amount: 600,
  isIncome: false,
  rolloverType: 'NONE',
  rolloverCap: null,
  flexGroup: null,
  alertWarnPercent: 80,
  alertCriticalPercent: 95,
  notes: null,
  sortOrder: 0,
  createdAt: '2026-02-01',
  updatedAt: '2026-02-01',
};

describe('BudgetCategoryForm', () => {
  describe('on a transfer income line', () => {
    const transferIncomeLine: BudgetCategory = {
      ...mockCategory,
      categoryId: null,
      category: null,
      isTransfer: true,
      isIncome: true,
      transferAccountId: 'acct-hisa',
      transferAccount: { id: 'acct-hisa', name: 'HISA' } as BudgetCategory['transferAccount'],
    };

    it('titles the dialog with the line name', () => {
      render(
        <BudgetCategoryForm
          category={transferIncomeLine}
          currencyCode="CAD"
          onSave={vi.fn()}
          onCancel={vi.fn()}
        />,
      );

      expect(screen.getByText('Edit: Transfers from HISA')).toBeInTheDocument();
    });

    it('does not offer the need / want / saving group', () => {
      render(
        <BudgetCategoryForm
          category={transferIncomeLine}
          currencyCode="CAD"
          onSave={vi.fn()}
          onCancel={vi.fn()}
        />,
      );

      expect(screen.queryByText('Category Group (50/30/20)')).not.toBeInTheDocument();
    });
  });

  it('titles an outgoing transfer line with its account', () => {
    render(
      <BudgetCategoryForm
        category={{
          ...mockCategory,
          categoryId: null,
          category: null,
          isTransfer: true,
          transferAccountId: 'acct-hisa',
          transferAccount: { id: 'acct-hisa', name: 'HISA' } as BudgetCategory['transferAccount'],
        }}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('Edit: HISA')).toBeInTheDocument();
    expect(screen.getByText('Category Group (50/30/20)')).toBeInTheDocument();
  });

  it('renders with category name', () => {
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('Edit: Groceries')).toBeInTheDocument();
  });

  it('renders form fields with initial values', () => {
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const amountInput = screen.getByLabelText('Budget Amount');
    expect(amountInput).toHaveValue('600.00');
  });

  describe('group inheritance', () => {
    it('names the inherited group on the empty choice and saves null for it', async () => {
      const handleSave = vi.fn().mockResolvedValue(undefined);
      render(
        <BudgetCategoryForm
          category={{ ...mockCategory, effectiveCategoryGroup: 'NEED' }}
          currencyCode="CAD"
          onSave={handleSave}
          onCancel={vi.fn()}
        />,
      );
      expect(screen.getByRole('option', { name: 'Inherit (Need)' })).toBeInTheDocument();
      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => {
        expect(handleSave).toHaveBeenCalledWith(expect.objectContaining({ categoryGroup: null }));
      });
    });

    it('reads Inherit (none) when nothing is inherited', () => {
      render(
        <BudgetCategoryForm
          category={mockCategory}
          currencyCode="CAD"
          onSave={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      expect(screen.getByRole('option', { name: 'Inherit (none)' })).toBeInTheDocument();
    });

    it('does not name an inherited group when the line has its own', () => {
      render(
        <BudgetCategoryForm
          category={{ ...mockCategory, categoryGroup: 'WANT', effectiveCategoryGroup: 'WANT' }}
          currencyCode="CAD"
          onSave={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      expect(screen.getByRole('option', { name: 'Inherit (none)' })).toBeInTheDocument();
    });
  });

  it('calls onSave with updated data on submit', async () => {
    const handleSave = vi.fn().mockResolvedValue(undefined);
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={handleSave}
        onCancel={vi.fn()}
      />,
    );

    const amountInput = screen.getByLabelText('Budget Amount');
    fireEvent.change(amountInput, { target: { value: '700' } });

    const saveButton = screen.getByText('Save');
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(handleSave).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 700 }),
      );
    });
  });

  describe('include subcategories (issue #2910)', () => {
    it('loads the line\'s switch and sends it changed', async () => {
      const handleSave = vi.fn().mockResolvedValue(undefined);
      render(
        <BudgetCategoryForm
          category={{ ...mockCategory, includeSubcategories: false }}
          currencyCode="CAD"
          onSave={handleSave}
          onCancel={vi.fn()}
        />,
      );

      const toggle = screen.getByRole('switch', { name: 'Include subcategories' });
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(toggle);
      fireEvent.click(screen.getByText('Save'));

      await waitFor(() => {
        expect(handleSave).toHaveBeenCalledWith(
          expect.objectContaining({ includeSubcategories: true }),
        );
      });
    });

    it('sends back the loaded value on an unedited save', async () => {
      const handleSave = vi.fn().mockResolvedValue(undefined);
      render(
        <BudgetCategoryForm
          category={{ ...mockCategory, includeSubcategories: true }}
          currencyCode="CAD"
          onSave={handleSave}
          onCancel={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByText('Save'));

      await waitFor(() => {
        expect(handleSave).toHaveBeenCalledWith(
          expect.objectContaining({ includeSubcategories: true }),
        );
      });
    });

    it('is not offered on a transfer line, and not sent', async () => {
      const handleSave = vi.fn().mockResolvedValue(undefined);
      render(
        <BudgetCategoryForm
          category={{
            ...mockCategory,
            categoryId: null,
            category: null,
            isTransfer: true,
            transferAccountId: 'acct-hisa',
            transferAccount: { id: 'acct-hisa', name: 'HISA' } as BudgetCategory['transferAccount'],
          }}
          currencyCode="CAD"
          onSave={handleSave}
          onCancel={vi.fn()}
        />,
      );

      expect(screen.queryByRole('switch', { name: 'Include subcategories' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(handleSave).toHaveBeenCalled());
      expect(handleSave.mock.calls[0][0]).not.toHaveProperty('includeSubcategories');
    });
  });

  it('calls onCancel when cancel button is clicked', () => {
    const handleCancel = vi.fn();
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={handleCancel}
      />,
    );

    fireEvent.click(screen.getByText('Cancel'));
    expect(handleCancel).toHaveBeenCalled();
  });

  it('shows saving state', () => {
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
        isSaving={true}
      />,
    );

    expect(screen.getByText('Saving...')).toBeInTheDocument();
  });

  it('shows rollover cap field when rollover type is not NONE', () => {
    const categoryWithRollover = {
      ...mockCategory,
      rolloverType: 'MONTHLY' as const,
    };

    render(
      <BudgetCategoryForm
        category={categoryWithRollover}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Rollover Cap (optional)')).toBeInTheDocument();
  });

  it('hides rollover cap field when rollover type is NONE', () => {
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('Rollover Cap (optional)')).not.toBeInTheDocument();
  });

  it('renders flex group input', () => {
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Flex Group (optional)')).toBeInTheDocument();
  });

  it('renders alert threshold inputs', () => {
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Warning at (%)')).toBeInTheDocument();
    expect(screen.getByLabelText('Critical at (%)')).toBeInTheDocument();
  });

  it('offers no remove action unless the caller can remove the line', () => {
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Remove from budget' })).not.toBeInTheDocument();
  });

  it('calls onRemove without saving when the remove action is clicked', () => {
    const handleRemove = vi.fn();
    const handleSave = vi.fn();
    render(
      <BudgetCategoryForm
        category={mockCategory}
        currencyCode="CAD"
        onSave={handleSave}
        onCancel={vi.fn()}
        onRemove={handleRemove}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove from budget' }));
    expect(handleRemove).toHaveBeenCalledTimes(1);
    expect(handleSave).not.toHaveBeenCalled();
  });

  describe('bucket select', () => {
    const buckets: BudgetBucket[] = [
      {
        id: 'bk-1',
        budgetId: 'budget-1',
        name: 'Fixed costs',
        targetType: 'PERCENT',
        targetValue: 50,
        carryOver: false,
        carryCap: null,
        sortOrder: 0,
        createdAt: '2026-11-01',
        updatedAt: '2026-11-01',
      },
      {
        id: 'bk-2',
        budgetId: 'budget-1',
        name: 'Savings',
        targetType: 'PERCENT',
        targetValue: 20,
        carryOver: true,
        carryCap: null,
        sortOrder: 1,
        createdAt: '2026-11-01',
        updatedAt: '2026-11-01',
      },
    ];

    const renderLine = (
      category: BudgetCategory,
      strategy: BudgetStrategy | undefined,
      handleSave = vi.fn().mockResolvedValue(undefined),
    ) => {
      render(
        <BudgetCategoryForm
          category={category}
          currencyCode="CAD"
          onSave={handleSave}
          onCancel={vi.fn()}
          strategy={strategy}
          buckets={buckets}
        />,
      );
      return handleSave;
    };

    it.each<BudgetStrategy | undefined>(['FIXED', 'FIFTY_THIRTY_TWENTY', 'ZERO_BASED', undefined])(
      'is not offered for a %s budget, and the save sends no bucketId',
      async (strategy) => {
        const handleSave = renderLine(mockCategory, strategy);
        expect(screen.queryByLabelText('Bucket')).not.toBeInTheDocument();

        fireEvent.click(screen.getByText('Save'));
        await waitFor(() => expect(handleSave).toHaveBeenCalled());
        expect(handleSave.mock.calls[0][0]).not.toHaveProperty('bucketId');
      },
    );

    it('is not offered for an income line of a Bucket budget', async () => {
      const handleSave = renderLine({ ...mockCategory, isIncome: true }, 'BUCKET');
      expect(screen.queryByLabelText('Bucket')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Save'));
      await waitFor(() => expect(handleSave).toHaveBeenCalled());
      expect(handleSave.mock.calls[0][0]).not.toHaveProperty('bucketId');
    });

    it('lists Unassigned and the budget buckets for an expense line of a Bucket budget', () => {
      renderLine({ ...mockCategory, bucketId: 'bk-2' }, 'BUCKET');
      const select = screen.getByLabelText('Bucket');

      expect(Array.from((select as HTMLSelectElement).options).map((o) => o.textContent)).toEqual([
        'Unassigned',
        'Fixed costs',
        'Savings',
      ]);
      expect(select).toHaveValue('bk-2');
    });

    it('sends the chosen bucket id', async () => {
      const handleSave = renderLine(mockCategory, 'BUCKET');
      fireEvent.change(screen.getByLabelText('Bucket'), { target: { value: 'bk-1' } });
      fireEvent.click(screen.getByText('Save'));

      await waitFor(() => expect(handleSave).toHaveBeenCalledWith(expect.objectContaining({ bucketId: 'bk-1' })));
    });

    it('sends null when the line is moved to Unassigned', async () => {
      const handleSave = renderLine({ ...mockCategory, bucketId: 'bk-2' }, 'BUCKET');
      fireEvent.change(screen.getByLabelText('Bucket'), { target: { value: '' } });
      fireEvent.click(screen.getByText('Save'));

      await waitFor(() => expect(handleSave).toHaveBeenCalledWith(expect.objectContaining({ bucketId: null })));
    });

    it('leaves the 50/30/20 group select as it is', () => {
      renderLine(mockCategory, 'BUCKET');
      expect(screen.getByText('Category Group (50/30/20)')).toBeInTheDocument();
    });
  });

  it('sends null for every optional field the user cleared (issue #2712 M-2)', async () => {
    const handleSave = vi.fn().mockResolvedValue(undefined);
    render(
      <BudgetCategoryForm
        category={{
          ...mockCategory,
          rolloverType: 'MONTHLY',
          rolloverCap: 100,
          flexGroup: 'Fun Money',
          categoryGroup: 'NEED',
          notes: 'Old note',
        }}
        currencyCode="CAD"
        onSave={handleSave}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Rollover Cap (optional)'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Flex Group (optional)'), { target: { value: '' } });
    fireEvent.change(screen.getByDisplayValue('Need'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Notes (optional)'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Save'));

    await waitFor(() => expect(handleSave).toHaveBeenCalled());
    const payload = handleSave.mock.calls[0][0];
    expect(payload).toHaveProperty('rolloverCap', null);
    expect(payload).toHaveProperty('flexGroup', null);
    expect(payload).toHaveProperty('categoryGroup', null);
    expect(payload).toHaveProperty('notes', null);
  });

  describe('names the period of the amount (#2710 M-14)', () => {
    const renderFor = (
      budgetType: 'MONTHLY' | 'ANNUAL' | 'PAY_PERIOD',
      line: BudgetCategory = mockCategory,
      incomeLinked = false,
    ) =>
      render(
        <BudgetCategoryForm
          category={line}
          currencyCode="CAD"
          onSave={vi.fn()}
          onCancel={vi.fn()}
          budgetType={budgetType}
          incomeLinked={incomeLinked}
        />,
      );

    it('says an Annual budget amount is per year', () => {
      renderFor('ANNUAL');
      expect(screen.getByText('Per year. Each month plans a twelfth of it.')).toBeInTheDocument();
    });

    it('says a Pay Period budget amount is per pay period', () => {
      renderFor('PAY_PERIOD');
      expect(screen.getByText(/^Per pay period\./)).toBeInTheDocument();
    });

    it('adds no note on a Monthly budget', () => {
      renderFor('MONTHLY');
      expect(screen.queryByText(/^Per (year|pay period)\./)).not.toBeInTheDocument();
    });

    it('adds no note to a percentage of income', () => {
      renderFor('ANNUAL', mockCategory, true);
      expect(screen.queryByText(/^Per year\./)).not.toBeInTheDocument();
    });

    it('keeps the note on an income line of an income-linked budget', () => {
      renderFor('ANNUAL', { ...mockCategory, isIncome: true }, true);
      expect(screen.getByText(/^Per year\./)).toBeInTheDocument();
    });
  });
});
