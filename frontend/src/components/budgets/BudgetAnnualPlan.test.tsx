import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@/test/render';
import { BudgetAnnualPlan } from './BudgetAnnualPlan';
import type { Budget, BudgetAnnualReport, BudgetCategory } from '@/types/budget';

const mockPush = vi.fn();
const mockRouter = { push: (...args: unknown[]) => mockPush(...args) };
vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/budgets/budget-1/plan',
  useParams: () => ({ id: 'budget-1' }),
}));

vi.mock('@/hooks/useFinancialToday', () => ({
  useFinancialToday: () => '2027-03-10',
}));

const getById = vi.fn();
const savePlan = vi.fn();
const getAnnualReport = vi.fn();
vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    getById: (...args: unknown[]) => getById(...args),
    savePlan: (...args: unknown[]) => savePlan(...args),
    getAnnualReport: (...args: unknown[]) => getAnnualReport(...args),
  },
}));

const toastMock = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
);
vi.mock('react-hot-toast', () => ({ default: toastMock }));

const line = (over: Partial<BudgetCategory>): BudgetCategory =>
  ({
    id: 'l',
    budgetId: 'budget-1',
    categoryId: 'c',
    category: { id: 'c', name: 'Cat', categoryType: 'expense', parent: null },
    transferAccount: null,
    transferAccountId: null,
    isTransfer: false,
    isIncome: false,
    amount: 0,
    rolloverType: 'NONE',
    monthAmounts: [],
    ...over,
  }) as BudgetCategory;

const budget = (over: Partial<Budget> = {}): Budget =>
  ({
    id: 'budget-1',
    name: 'Household',
    strategy: 'FIXED',
    budgetType: 'MONTHLY',
    incomeLinked: false,
    currencyCode: 'EUR',
    categories: [
      line({
        id: 'pension',
        isIncome: true,
        amount: 2000,
        category: { id: 'p', name: 'Pension', categoryType: 'income', parent: null },
        monthAmounts: [{ id: 'm1', budgetCategoryId: 'pension', month: '2027-04-01', amount: 4000 }],
      }),
      line({
        id: 'groceries',
        amount: 500,
        category: { id: 'g', name: 'Groceries', categoryType: 'expense', parent: null },
      }),
      line({
        id: 'savings',
        amount: 100,
        rolloverType: 'MONTHLY',
        category: { id: 's', name: 'Savings', categoryType: 'expense', parent: null },
      }),
    ],
    ...over,
  }) as Budget;

async function renderPlan() {
  await act(async () => {
    render(<BudgetAnnualPlan budgetId="budget-1" />);
  });
}

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('BudgetAnnualPlan', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getById.mockResolvedValue(budget());
  });

  it('shows each line by month with its year and the net cash flow', async () => {
    await renderPlan();
    expect(getById).toHaveBeenCalledWith('budget-1');
    expect(screen.getByText('2027')).toBeInTheDocument();
    // Pension: 2,000 for eleven months and 4,000 in April.
    expect(within(rowOf('Pension')).getByText(/26,000/)).toBeInTheDocument();
    // The rolling line is read-only.
    expect(within(rowOf('Savings')).getByText('Rolls over')).toBeInTheDocument();
    expect(within(rowOf('Savings')).queryByRole('textbox')).toBeNull();
    // Net: 26,000 income less 7,200 of expenses.
    expect(within(rowOf('Net cash flow')).getByText(/18,800/)).toBeInTheDocument();
  });

  it("greys a line's own amount with an important colour, which the global dark input rule would otherwise override", async () => {
    await renderPlan();
    const own = screen.getByRole('textbox', { name: /Pension, Jan/ });
    const planned = screen.getByRole('textbox', { name: /Pension, Apr/ });
    // globals.css sets `.dark [type='text'] { color }` outside Tailwind's
    // layers, so a plain `dark:text-gray-500` loses and every cell reads white.
    expect(own.className).toContain('dark:text-gray-500!');
    expect(own.className).toContain('text-gray-400!');
    expect(planned.className).not.toContain('text-gray-400!');
  });

  it('saves only the edited cells and adopts the answer', async () => {
    savePlan.mockResolvedValue(budget());
    await renderPlan();
    const save = screen.getByRole('button', { name: 'Save Plan' });
    expect(save).toBeDisabled();

    const january = screen.getByRole('textbox', { name: /Groceries, Jan/ });
    await act(async () => {
      fireEvent.focus(january);
      fireEvent.change(january, { target: { value: '650' } });
      fireEvent.blur(january);
    });
    expect(screen.getByText('1 unsaved change')).toBeInTheDocument();
    // The year total moves before the save.
    expect(within(rowOf('Groceries')).getByText(/6,150/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save Plan' }));
    });
    expect(savePlan).toHaveBeenCalledWith('budget-1', [
      { budgetCategoryId: 'groceries', month: '2027-01', amount: 650 },
    ]);
    expect(toastMock.success).toHaveBeenCalledWith('Plan saved');
    expect(screen.queryByText('1 unsaved change')).toBeNull();
  });

  it('sets one amount across a range of months of the selected lines', async () => {
    await renderPlan();
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Groceries' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Set Amount' }));
    });
    const dialog = screen.getByRole('dialog');
    const amount = within(dialog).getByLabelText('Amount');
    await act(async () => {
      fireEvent.focus(amount);
      fireEvent.change(amount, { target: { value: '0' } });
      fireEvent.blur(amount);
      fireEvent.change(within(dialog).getByLabelText('From'), { target: { value: '2027-11' } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Set Amount' }));
    });
    expect(screen.getByText('2 unsaved changes')).toBeInTheDocument();
    expect(within(rowOf('Groceries')).getByText(/5,000/)).toBeInTheDocument();
  });

  it("copies last year's known actuals and says how many were unknown", async () => {
    const report = {
      year: 2026,
      ytdThrough: '2026-12',
      expense: {
        rows: [
          {
            key: 'groceries',
            kind: 'line',
            budgetCategoryId: 'groceries',
            categoryId: 'g',
            name: 'Groceries',
            months: [
              { budgeted: 500, actual: 480, knownActual: 480, variance: -20 },
              { budgeted: 500, actual: null, knownActual: 10, variance: null },
            ],
            children: [],
          },
        ],
      },
      income: { rows: [] },
    } as unknown as BudgetAnnualReport;
    getAnnualReport.mockResolvedValue(report);
    await renderPlan();
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Groceries' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy Actuals' }));
    });
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      fireEvent.change(within(dialog).getByLabelText('Actuals from'), { target: { value: 'lastYear' } });
      fireEvent.change(within(dialog).getByLabelText('To'), { target: { value: '2027-02' } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Copy Actuals' }));
    });
    expect(getAnnualReport).toHaveBeenCalledWith('budget-1', 2026);
    expect(toastMock).toHaveBeenCalledWith(expect.stringContaining('1 month was left'));
    expect(screen.getByText('1 unsaved change')).toBeInTheDocument();
  });

  it("copies this year's actuals only for the months that have finished", async () => {
    getAnnualReport.mockResolvedValue({
      year: 2027,
      ytdThrough: '2027-03',
      income: { rows: [] },
      expense: {
        rows: [
          {
            key: 'groceries',
            kind: 'line',
            budgetCategoryId: 'groceries',
            months: Array.from({ length: 12 }, (_, i) => ({
              budgeted: 500,
              actual: i < 3 ? 450 : 0,
              knownActual: i < 3 ? 450 : 0,
              variance: i < 3 ? -50 : -500,
            })),
            children: [],
          },
        ],
      },
    } as unknown as BudgetAnnualReport);
    await renderPlan();
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Groceries' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy Actuals' }));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Copy Actuals' }));
    });
    expect(getAnnualReport).toHaveBeenCalledWith('budget-1', 2027);
    // Today is 10 March: March is under way, so it is left with April onwards.
    expect(toastMock).toHaveBeenCalledWith(expect.stringContaining('10 months were left'));
    expect(screen.getByText('2 unsaved changes')).toBeInTheDocument();
    expect(within(rowOf('Groceries')).getByText(/5,900/)).toBeInTheDocument();
  });

  it('explains why a budget that is not Fixed has no plan', async () => {
    getById.mockResolvedValue(budget({ strategy: 'ROLLOVER' }));
    await renderPlan();
    expect(screen.getByText('Monthly amounts need a Fixed budget')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Plan' })).toBeNull();
  });
});
