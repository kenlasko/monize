import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@/test/render';
import { BudgetWizard } from './BudgetWizard';
import type { ApplyBudgetCategoryData } from '@/types/budget';

/**
 * The whole wizard with no step mocked, from Skip Analysis to Create Budget
 * (issue #2911): what a line ticked by hand carries into the apply request.
 */

const mockGenerate = vi.fn();
const mockApplyGenerated = vi.fn();
vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    generate: (...args: unknown[]) => mockGenerate(...args),
    applyGenerated: (...args: unknown[]) => mockApplyGenerated(...args),
  },
}));

vi.mock('@/lib/categories', () => ({
  categoriesApi: {
    getAll: () =>
      Promise.resolve([
        { id: 'cat-groceries', name: 'Groceries', parentId: null, categoryType: 'expense' },
        { id: 'cat-salary', name: 'Salary', parentId: null, categoryType: 'income' },
      ]),
  },
}));

vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: () =>
      Promise.resolve([
        { id: 'acc-savings', name: 'Savings', accountType: 'SAVINGS', accountSubType: null, isClosed: false },
      ]),
  },
}));

describe('BudgetWizard: a budget started without the analysis', () => {
  const originalPushState = window.history.pushState;
  const originalBack = window.history.back;

  beforeEach(() => {
    vi.clearAllMocks();
    mockApplyGenerated.mockResolvedValue({ id: 'budget-1' });
    window.history.pushState = vi.fn();
    window.history.back = vi.fn();
  });

  afterEach(() => {
    window.history.pushState = originalPushState;
    window.history.back = originalBack;
  });

  const startSkipped = async (strategyTestId: string) => {
    const onComplete = vi.fn();
    render(<BudgetWizard onComplete={onComplete} onCancel={vi.fn()} defaultCurrency="USD" />);
    fireEvent.click(screen.getByTestId(strategyTestId));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Skip Analysis' }));
    });
    return onComplete;
  };

  const typeAmount = (rowName: string, value: string) => {
    const row = screen.getByRole('checkbox', { name: rowName }).closest('tr') as HTMLElement;
    const input = within(row).getByRole('textbox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  };

  const finish = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Next: Configure' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next: Review' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Budget' }));
    });
    expect(mockApplyGenerated).toHaveBeenCalledTimes(1);
    const lines = mockApplyGenerated.mock.calls[0][0].categories as ApplyBudgetCategoryData[];
    return {
      category: (id: string) => lines.find((l) => l.categoryId === id && !l.transferAccountId),
      transfer: (id: string) => lines.find((l) => l.transferAccountId === id && !l.isIncome),
      count: lines.length,
    };
  };

  it('saves a Rollover budget\'s hand-ticked lines with monthly rollover and the typed amounts', async () => {
    const onComplete = await startSkipped('strategy-ROLLOVER');
    expect(mockGenerate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Groceries' }));
    typeAmount('Groceries', '450');
    const transfersTable = screen.getByText('Transfers / Savings').closest('table') as HTMLElement;
    fireEvent.click(within(transfersTable).getByRole('checkbox', { name: /Savings/ }));
    const savingsRow = within(transfersTable).getByRole('checkbox', { name: /Savings/ }).closest('tr') as HTMLElement;
    const savingsInput = within(savingsRow).getByRole('textbox');
    fireEvent.focus(savingsInput);
    fireEvent.change(savingsInput, { target: { value: '200' } });
    fireEvent.blur(savingsInput);

    const sent = await finish();
    expect(sent.count).toBe(2);
    expect(sent.category('cat-groceries')).toMatchObject({ amount: 450, rolloverType: 'MONTHLY', isIncome: false });
    expect(sent.transfer('acc-savings')).toMatchObject({ amount: 200, rolloverType: 'MONTHLY', isTransfer: true });
    expect(onComplete).toHaveBeenCalled();
  });

  it('saves a 50/30/20 budget\'s hand-ticked expense with its group', async () => {
    await startSkipped('strategy-FIFTY_THIRTY_TWENTY');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Groceries' }));
    typeAmount('Groceries', '300');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Salary' }));
    typeAmount('Salary', '5000');

    const sent = await finish();
    expect(sent.category('cat-groceries')).toMatchObject({ amount: 300, categoryGroup: 'NEED', rolloverType: 'NONE' });
    expect(sent.category('cat-salary')).toMatchObject({ amount: 5000, isIncome: true });
  });
});
