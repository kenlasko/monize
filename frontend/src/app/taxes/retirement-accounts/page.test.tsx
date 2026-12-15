import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@/test/render';
import toast from 'react-hot-toast';
import { planFixture, planYearsFixture, summaryFixture } from '@/test/retirement-plan-fixtures';
import { useRetirementPlanYearsStore } from '@/store/retirementPlanYearsStore';
import RetirementAccountsPage from './page';

vi.mock('@/components/auth/ProtectedRoute', () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useOnUndoRedo', () => ({ useOnUndoRedo: vi.fn() }));
vi.mock('@/hooks/useOnAiAction', () => ({ useOnAiAction: vi.fn() }));
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2026-06-01' }));

const FORM_PAYLOAD = { name: 'New plan', currencyCode: 'CAD' };
// The plan form is loaded through dynamic() and written elsewhere; a stub shows what the page handed it.
vi.mock('next/dynamic', () => ({
  default: () =>
    function PlanFormStub(props: any) {
      return (
        <div data-testid="plan-form">
          {props.plan && <span data-testid="editing">{props.plan.name}</span>}
          <span data-testid="accounts">{props.accounts.length}</span>
          <span data-testid="categories">{props.categories.length}</span>
          <span data-testid="payees">{props.payees.length}</span>
          <span data-testid="forms">{props.taxForms.length}</span>
          <button type="button" onClick={() => props.onSubmit(FORM_PAYLOAD).catch(() => {})}>
            Submit stub
          </button>
        </div>
      );
    },
}));

const mockList = vi.fn();
const mockYears = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockPutYear = vi.fn();
vi.mock('@/lib/retirement-plans', () => ({
  retirementPlansApi: {
    list: (...args: unknown[]) => mockList(...args),
    years: (...args: unknown[]) => mockYears(...args),
    create: (...args: unknown[]) => mockCreate(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
    putYear: (...args: unknown[]) => mockPutYear(...args),
  },
}));
const mockAccounts = vi.fn();
vi.mock('@/lib/accounts', () => ({ accountsApi: { getAll: (...args: unknown[]) => mockAccounts(...args) } }));
const mockCategories = vi.fn();
vi.mock('@/lib/categories', () => ({ categoriesApi: { getAll: (...args: unknown[]) => mockCategories(...args) } }));
const mockPayees = vi.fn();
vi.mock('@/lib/payees', () => ({ payeesApi: { getAll: (...args: unknown[]) => mockPayees(...args) } }));
const mockTaxForms = vi.fn();
vi.mock('@/lib/tax-forms', () => ({ taxFormsApi: { getAll: (...args: unknown[]) => mockTaxForms(...args) } }));

async function renderPage() {
  await act(async () => {
    render(<RetirementAccountsPage />);
  });
}

describe('RetirementAccountsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue([planFixture()]);
    mockYears.mockResolvedValue([planYearsFixture()]);
    useRetirementPlanYearsStore.setState({ choices: {}, othersShown: {} });
    mockAccounts.mockResolvedValue([{ id: 'acc-rrsp' }]);
    mockCategories.mockResolvedValue([{ id: 'cat-rrsp' }, { id: 'cat-2' }]);
    mockPayees.mockResolvedValue([]);
    mockTaxForms.mockResolvedValue([]);
    mockCreate.mockResolvedValue(planFixture());
    mockUpdate.mockResolvedValue(planFixture());
    mockDelete.mockResolvedValue(undefined);
  });

  it('loads the plans with their years and shows a card each', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Retirement Accounts' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "Ken's RRSP" })).toBeInTheDocument();
    expect(screen.getByText('Plan year 2026')).toBeInTheDocument();
    expect(mockYears).toHaveBeenCalledWith();
    expect(screen.getByRole('link', { name: 'Back to Taxes' })).toHaveAttribute('href', '/taxes');
    expect(screen.getByRole('button', { name: 'Switch to another tax tool' })).toBeInTheDocument();
  });

  it('shows a failed load as a failure with a retry, never as an empty list', async () => {
    mockList.mockRejectedValueOnce(new Error('boom'));
    await renderPage();
    expect(screen.getByRole('alert')).toHaveTextContent('The retirement plans could not be loaded');
    expect(screen.queryByText('No retirement plans yet')).not.toBeInTheDocument();
    expect(toast.error).toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.getByRole('heading', { name: "Ken's RRSP" })).toBeInTheDocument();
  });

  it('treats a plan whose years are missing as a failed load', async () => {
    mockYears.mockResolvedValue([]);
    await renderPage();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: "Ken's RRSP" })).not.toBeInTheDocument();
  });

  it('shows the empty state with its help link and a create button', async () => {
    mockList.mockResolvedValue([]);
    mockYears.mockResolvedValue([]);
    await renderPage();
    expect(screen.getByText('No retirement plans yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'How this works' })).toHaveAttribute(
      'href',
      'https://www.monize.net/docs/taxes#creating-a-retirement-plan',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create Your First Plan' }));
    expect(screen.getByTestId('plan-form')).toBeInTheDocument();
  });

  it('creates a plan from the form, then reloads', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: '+ New Plan' }));
    expect(screen.queryByTestId('editing')).not.toBeInTheDocument();
    expect(screen.getByTestId('accounts')).toHaveTextContent('1');
    expect(screen.getByTestId('categories')).toHaveTextContent('2');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit stub' }));
    });
    expect(mockCreate).toHaveBeenCalledWith(FORM_PAYLOAD);
    expect(toast.success).toHaveBeenCalledWith('Plan created');
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('plan-form')).not.toBeInTheDocument();
  });

  it('keeps the form open and shows the error when a create fails', async () => {
    mockCreate.mockRejectedValue(new Error('refused'));
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: '+ New Plan' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit stub' }));
    });
    expect(toast.error).toHaveBeenCalled();
    expect(screen.getByTestId('plan-form')).toBeInTheDocument();
    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it('opens the form on the plan when its card is edited and updates it', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: "Edit Ken's RRSP" }));
    expect(screen.getByTestId('editing')).toHaveTextContent("Ken's RRSP");
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit stub' }));
    });
    expect(mockUpdate).toHaveBeenCalledWith('plan-1', FORM_PAYLOAD);
    expect(toast.success).toHaveBeenCalledWith('Plan updated');
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it('keeps the years as they were opened after a reload, and re-reads them when figures are saved', async () => {
    mockYears.mockResolvedValue([planYearsFixture([summaryFixture(), summaryFixture({ taxYear: 2025 })])]);
    mockPutYear.mockResolvedValue(planFixture());
    await renderPage();
    const isOpen = (year: number) =>
      screen.getByRole('button', { name: `Plan year ${year}` }).getAttribute('aria-expanded');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show Other Years' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Plan year 2025' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enter figures for 2025' }));
    });
    const amount = screen.getByLabelText(/RRSP deduction limit \(CAD\)/);
    await act(async () => {
      fireEvent.change(amount, { target: { value: '100' } });
      fireEvent.blur(amount);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    await waitFor(() => expect(mockYears).toHaveBeenCalledTimes(2));
    expect([isOpen(2026), isOpen(2025)]).toEqual(['true', 'true']);
  });

  it('expands every year of every plan, hidden ones included, and collapses them to their bars', async () => {
    mockList.mockResolvedValue([planFixture(), planFixture({ id: 'plan-2', name: 'TFSA' })]);
    mockYears.mockResolvedValue([
      planYearsFixture([summaryFixture(), summaryFixture({ taxYear: 2025 })]),
      planYearsFixture([summaryFixture({ planId: 'plan-2' })], { planId: 'plan-2' }),
    ]);
    await renderPage();
    const states = () =>
      screen.getAllByRole('button', { name: /^Plan year/ }).map((button) => button.getAttribute('aria-expanded'));
    expect(states()).toEqual(['true', 'true']);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Expand All' }));
    });
    expect(states()).toEqual(['true', 'true', 'true']);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Collapse All' }));
    });
    expect(states()).toEqual(['false', 'false', 'false']);
  });

  it('offers no expand or collapse for a single year', async () => {
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Expand All' })).not.toBeInTheDocument();
  });

  it('offers no new plan until the accounts and categories it needs have loaded', async () => {
    mockAccounts.mockRejectedValueOnce(new Error('boom'));
    await renderPage();
    expect(screen.getByRole('button', { name: '+ New Plan' })).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.getByRole('button', { name: '+ New Plan' })).toBeEnabled();
  });

  it('shows the plan as saved, and says the page is stale, when the reload after a save fails', async () => {
    mockUpdate.mockResolvedValue(planFixture({ name: 'Renamed plan' }));
    await renderPage();
    mockList.mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(screen.getByRole('button', { name: "Edit Ken's RRSP" }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit stub' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('The page could not be refreshed');
    // The next edit opens on what was saved, not on the plan from before it.
    fireEvent.click(screen.getByRole('button', { name: 'Edit Renamed plan' }));
    expect(screen.getByTestId('editing')).toHaveTextContent('Renamed plan');
    mockList.mockResolvedValue([planFixture({ name: 'Renamed plan' })]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('lists a new plan even when the reload after creating it fails', async () => {
    mockCreate.mockResolvedValue(planFixture({ id: 'plan-2', name: 'New plan' }));
    await renderPage();
    mockYears.mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(screen.getByRole('button', { name: '+ New Plan' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit stub' }));
    });
    expect(screen.getByRole('heading', { name: 'New plan' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('The page could not be refreshed');
  });

  it('drops a list read before a delete, so the deleted plan does not come back', async () => {
    await renderPage();
    // A reload that has read the plan and is slow to answer.
    let answer: (plans: unknown[]) => void = () => {};
    mockList.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByRole('button', { name: "Edit Ken's RRSP" }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit stub' }));
    });
    mockList.mockResolvedValue([]);
    mockYears.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: "Delete Ken's RRSP" }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    await act(async () => {
      answer([planFixture()]);
    });
    expect(screen.queryByRole('heading', { name: "Ken's RRSP" })).not.toBeInTheDocument();
    expect(screen.getByText('No retirement plans yet')).toBeInTheDocument();
  });

  it('keeps a saved year over a list read before it', async () => {
    const withFigure = (amount: number) =>
      planFixture({
        limits: [{ ...planFixture().limits[0], years: [{ taxYear: 2026, amount }] }],
      });
    mockPutYear.mockResolvedValue(withFigure(21000));
    await renderPage();
    let answer: (plans: unknown[]) => void = () => {};
    mockList.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByRole('button', { name: "Edit Ken's RRSP" }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit stub' }));
    });
    mockList.mockResolvedValue([withFigure(21000)]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enter figures for 2026' }));
    });
    const amount = screen.getByLabelText(/RRSP deduction limit \(CAD\)/);
    await act(async () => {
      fireEvent.change(amount, { target: { value: '21000' } });
      fireEvent.blur(amount);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    await act(async () => {
      answer([planFixture()]);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enter figures for 2026' }));
    });
    expect(screen.getByLabelText(/RRSP deduction limit \(CAD\)/)).toHaveValue('21,000.00');
  });

  it('asks before deleting and removes the plan', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: "Delete Ken's RRSP" }));
    expect(screen.getByText(/Its limits, contribution kinds and yearly figures are removed/)).toBeInTheDocument();
    expect(mockDelete).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    expect(mockDelete).toHaveBeenCalledWith('plan-1');
    expect(screen.queryByRole('heading', { name: "Ken's RRSP" })).not.toBeInTheDocument();
    expect(screen.getByText('No retirement plans yet')).toBeInTheDocument();
  });

  it('keeps the plan and says so when a delete fails', async () => {
    mockDelete.mockRejectedValue(new Error('refused'));
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: "Delete Ken's RRSP" }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    expect(toast.error).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: "Ken's RRSP" })).toBeInTheDocument();
  });
});
