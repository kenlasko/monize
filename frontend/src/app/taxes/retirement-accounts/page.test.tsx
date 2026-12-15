import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@/test/render';
import toast from 'react-hot-toast';
import { planFixture, summaryFixture } from '@/test/retirement-plan-fixtures';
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
const mockSummaries = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
vi.mock('@/lib/retirement-plans', () => ({
  retirementPlansApi: {
    list: (...args: unknown[]) => mockList(...args),
    summaries: (...args: unknown[]) => mockSummaries(...args),
    create: (...args: unknown[]) => mockCreate(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
    putYear: vi.fn(),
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
    mockSummaries.mockResolvedValue([summaryFixture()]);
    mockAccounts.mockResolvedValue([{ id: 'acc-rrsp' }]);
    mockCategories.mockResolvedValue([{ id: 'cat-rrsp' }, { id: 'cat-2' }]);
    mockPayees.mockResolvedValue([]);
    mockTaxForms.mockResolvedValue([]);
    mockCreate.mockResolvedValue(planFixture());
    mockUpdate.mockResolvedValue(planFixture());
    mockDelete.mockResolvedValue(undefined);
  });

  it('loads the plans with their default-year summaries and shows a card each', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Retirement Accounts' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "Ken's RRSP" })).toBeInTheDocument();
    expect(screen.getByText('Plan year 2026')).toBeInTheDocument();
    expect(mockSummaries).toHaveBeenCalledWith();
    expect(screen.getByRole('link', { name: 'Back to Taxes' })).toHaveAttribute('href', '/taxes');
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

  it('treats a plan whose summary is missing as a failed load', async () => {
    mockSummaries.mockResolvedValue([]);
    await renderPage();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: "Ken's RRSP" })).not.toBeInTheDocument();
  });

  it('shows the empty state with its help link and a create button', async () => {
    mockList.mockResolvedValue([]);
    mockSummaries.mockResolvedValue([]);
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

  it('keeps the card at the year it showed after a reload', async () => {
    mockSummaries.mockResolvedValueOnce([summaryFixture()]).mockResolvedValue([summaryFixture({ taxYear: 2025 })]);
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "Previous plan year of Ken's RRSP" }));
    });
    expect(await screen.findByText('Plan year 2025')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: "Edit Ken's RRSP" }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Submit stub' }));
    });
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mockSummaries).toHaveBeenLastCalledWith(2025));
    expect(screen.getByText('Plan year 2025')).toBeInTheDocument();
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
