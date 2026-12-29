import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { act, cleanup, fireEvent, render, screen, within } from '@/test/render';
import { readyForAppReload } from '@/lib/before-reload';
import { useAuthStore } from '@/store/authStore';
import type { ApplyBudgetCategoryData } from '@/types/budget';
import { BudgetWizardEntry } from './BudgetWizardEntry';

/**
 * Issue #3407: the wizard's work survives a reload. Every step is the real one;
 * the server is a small one in memory that keeps the draft by the rules of
 * docs/specs/budget-wizard-draft.md section 4, as JSON.
 */

const server = vi.hoisted(() => ({
  draft: null as null | { id: string; revision: number; formatVersion: number; payload: string; updatedAt: string; sessionId: string },
  budgets: [] as any[],
  failSaves: false,
  loseCreateAnswer: false,
}));
const refuse = (errorCode: string) => Object.assign(new Error(errorCode), { response: { status: 409, data: { errorCode, message: errorCode } } });

vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/api', () => ({
  default: {
    get: vi.fn(async () => ({
      data: { draft: server.draft && { ...server.draft, payload: JSON.parse(server.draft.payload) } },
    })),
    put: vi.fn(async (url: string, data: any) => {
      if (server.failSaves) throw new Error('offline');
      const id = url.split('/').pop() as string;
      const stored = server.draft;
      if (stored && stored.id !== id) throw refuse('BUDGET_DRAFT_EXISTS');
      if (!stored && data.baseRevision > 0) throw refuse('BUDGET_DRAFT_GONE');
      if (stored && stored.sessionId === data.sessionId && stored.revision === data.revision) {
        return { data: { id, revision: stored.revision, updatedAt: stored.updatedAt } };
      }
      if (stored && (data.revision <= stored.revision || (stored.sessionId !== data.sessionId && stored.revision !== data.baseRevision))) {
        throw refuse('BUDGET_DRAFT_CHANGED');
      }
      server.draft = { id, ...data, payload: JSON.stringify(data.payload), updatedAt: '2026-12-29T10:42:00Z' };
      return { data: { id, revision: data.revision, updatedAt: '2026-12-29T10:42:00Z' } };
    }),
    delete: vi.fn(async (_url: string, { params }: { params: { revision: number } }) => {
      if (server.draft && server.draft.revision !== params.revision) throw refuse('BUDGET_DRAFT_CHANGED');
      server.draft = null;
      return {};
    }),
  },
}));

const statistics = (suggested: number) => ({
  suggested, average: suggested, median: suggested, p25: suggested, p75: suggested, min: 0, max: suggested,
  stdDev: 0, monthlyAmounts: [suggested], monthlyOccurrences: 1, isFixed: false, seasonalMonths: [],
});
const mockGenerate = vi.fn();
const mockApply = vi.fn();
const mockForget = vi.fn();
vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    generate: (...args: unknown[]) => mockGenerate(...args),
    applyGenerated: (...args: unknown[]) => mockApply(...args),
    forgetCached: () => mockForget(),
  },
}));

const categories = [
  { id: 'c-food', name: 'Food', parentId: null, categoryType: 'expense' },
  { id: 'c-fun', name: 'Fun', parentId: null, categoryType: 'expense' },
  { id: 'c-pay', name: 'Salary', parentId: null, categoryType: 'income' },
];
const mockCategories = vi.fn();
vi.mock('@/lib/categories', () => ({ categoriesApi: { getAllFresh: () => mockCategories() } }));
const mockAccounts = vi.fn();
const mockShared = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAllFresh: (...args: unknown[]) => mockAccounts(...args),
    getTransferCandidates: () => mockShared(),
  },
}));

describe('the budget wizard draft', () => {
  const pushState = window.history.pushState;
  const back = window.history.back;
  const onComplete = vi.fn();
  const onCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(server, { draft: null, budgets: [], failSaves: false, loseCreateAnswer: false });
    mockCategories.mockResolvedValue(categories);
    mockAccounts.mockResolvedValue([{ id: 'a-save', name: 'Savings', isClosed: false }]);
    mockShared.mockResolvedValue([]);
    mockGenerate.mockResolvedValue({
      categories: [
        { ...statistics(5000), categoryId: 'c-pay', categoryName: 'Salary', isIncome: true },
        { ...statistics(400), categoryId: 'c-food', categoryName: 'Food', isIncome: false },
        { ...statistics(120), categoryId: 'c-fun', categoryName: 'Fun', isIncome: false },
      ],
      transfers: [{ ...statistics(300), accountId: 'a-save', accountName: 'Savings', accountType: 'SAVINGS' }],
      incomeTransfers: [],
      estimatedMonthlyIncome: 5000,
      totalBudgeted: 520,
      totalTransfers: 300,
      projectedMonthlySavings: 4180,
      analysisWindow: { startDate: '2026-06-01', endDate: '2026-11-30', months: 6 },
    });
    mockApply.mockImplementation(async (data: any) => {
      if (!server.draft || server.draft.id !== data.draft?.id) throw refuse('BUDGET_DRAFT_GONE');
      if (server.draft.revision !== data.draft.revision) throw refuse('BUDGET_DRAFT_CHANGED');
      server.draft = null;
      server.budgets.push(data);
      if (server.loseCreateAnswer) throw new Error('timeout');
      return { id: 'budget-1' };
    });
    window.history.pushState = vi.fn();
    window.history.back = vi.fn();
  });

  afterEach(() => {
    cleanup();
    window.history.pushState = pushState;
    window.history.back = back;
    useAuthStore.setState({ actingAsUserId: null });
  });

  const click = (name: string | RegExp) =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });
  const open = (props: { resume?: boolean } = {}) =>
    act(async () => {
      render(<BudgetWizardEntry onComplete={onComplete} onCancel={onCancel} defaultCurrency="USD" {...props} />);
    });
  const rowOf = (name: string) =>
    screen.getByRole('checkbox', { name }).closest('tr') as HTMLElement;
  const amountOf = (name: string) => within(rowOf(name)).getByRole('textbox') as HTMLInputElement;
  const typeAmount = (name: string, value: string) => {
    fireEvent.focus(amountOf(name));
    fireEvent.change(amountOf(name), { target: { value } });
    fireEvent.blur(amountOf(name));
  };
  /** The history entry the wizard on screen pushed for a step. */
  const entryOf = (step: number) =>
    vi.mocked(window.history.pushState).mock.calls.map(([state]) => state).findLast((state) => state.wizardStep === step);
  const popTo = (state: unknown) =>
    act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    });
  /** Starts a budget and edits it as far as the Configure step. */
  const work = async () => {
    await open();
    fireEvent.click(screen.getByTestId('strategy-FIXED'));
    await click('12 months');
    await click('Analyze My Spending');
    typeAmount('Food', '455.5');
    typeAmount('Salary', '5200');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fun' }));
    await click('Next: Configure');
    fireEvent.change(screen.getByDisplayValue(/Budget$/), { target: { value: 'Household' } });
  };
  /** The browser goes away: the page is hidden, then gone. */
  const reload = async () => {
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    Reflect.deleteProperty(document, 'visibilityState');
    cleanup();
  };

  it('brings back every choice after a reload midway, and creates one budget', async () => {
    await work();
    await reload();
    expect(server.draft).not.toBeNull();
    expect(server.budgets).toEqual([]);

    await open();
    expect(screen.getByText('Household, step 3 of 4: Configure')).toBeInTheDocument();
    await click('Resume draft');

    // On the step it was left, on the figures it was made from.
    expect(screen.getByDisplayValue('Household')).toBeInTheDocument();
    expect(screen.getByText(/come from your analysis of/)).toBeInTheDocument();
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: entryOf(1) }));
    });
    expect(amountOf('Food').value).toBe('455.50');
    expect(amountOf('Salary').value).toBe('5200.00');
    expect(screen.getByRole('checkbox', { name: 'Fun' })).not.toBeChecked();
    expect(mockGenerate).toHaveBeenCalledTimes(1);

    await click('Next: Configure');
    await click('Next: Review');
    await click('Create Budget');

    expect(server.budgets).toHaveLength(1);
    const [budget] = server.budgets;
    expect(budget.name).toBe('Household');
    expect(
      budget.categories.map((l: ApplyBudgetCategoryData) => [l.categoryId ?? l.transferAccountId, l.amount]),
    ).toEqual([['c-pay', 5200], ['c-food', 455.5], ['a-save', 300]]);
    expect(onComplete).toHaveBeenCalledTimes(1);
    cleanup();
    expect(server.draft).toBeNull();
  });

  it('creates no second budget when the first answer was lost', async () => {
    await work();
    await click('Next: Review');
    server.loseCreateAnswer = true;
    await click('Create Budget');
    expect(onComplete).not.toHaveBeenCalled();

    await click('Create Budget');
    expect(server.budgets).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('already used to create a budget');
    expect(screen.getByRole('button', { name: 'Create Budget' })).toBeDisabled();
    await click('Go to Budgets');
    expect(mockForget).toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft when the budget is refused', async () => {
    await work();
    await click('Next: Review');
    mockApply.mockRejectedValueOnce(new Error('nope'));
    await click('Create Budget');
    expect(server.draft).not.toBeNull();
    await click('Create Budget');
    expect(server.budgets).toHaveLength(1);
  });

  it('saves and leaves, and stays open when it cannot save', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save and exit' })).not.toBeInTheDocument();
    await click('12 months');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();

    server.failSaves = true;
    await click('Save and exit');
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('not saved');

    server.failSaves = false;
    await click('Try again');
    expect(screen.getByText(/^Draft saved /)).toBeInTheDocument();
    await click('Save and exit');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('starts new only after the draft is discarded by name', async () => {
    await work();
    await reload();
    await open();
    await click('Discard draft and start new');
    expect(server.draft).not.toBeNull();
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }));
    });
    expect(server.draft).toBeNull();
    expect(screen.getByText('Choose a Budget Strategy')).toBeInTheDocument();
  });

  it('names what is gone, and waits for it to be removed', async () => {
    await work();
    await reload();
    mockCategories.mockResolvedValue(categories.filter((c) => c.id !== 'c-food'));
    mockAccounts.mockResolvedValue([{ id: 'a-save', name: 'Savings', isClosed: true, closedDate: null }]);
    await open({ resume: true });

    const notice = screen.getByRole('alert');
    expect(notice).toHaveTextContent('Food (this category no longer exists)$455.50/mo');
    expect(notice).toHaveTextContent('Savings (transfer to a closed account)$300.00/mo');
    await click('Next: Review');
    expect(screen.getByRole('button', { name: 'Create Budget' })).toBeDisabled();

    await click('Remove Food');
    expect(screen.getByRole('button', { name: 'Create Budget' })).toBeDisabled();
    await click('Remove Savings');
    await click('Create Budget');
    expect(server.budgets[0].categories.map((l: ApplyBudgetCategoryData) => l.categoryId)).toEqual(['c-pay']);
  });

  it('is current again once the analysis is, though its category changed type', async () => {
    await work();
    await reload();
    mockCategories.mockResolvedValue(categories.map((c) => (c.id === 'c-food' ? { ...c, categoryType: 'income' } : c)));
    await open({ resume: true });
    expect(screen.getByRole('alert')).toHaveTextContent("Food (this category's type has changed)$455.50/mo");

    await popTo(entryOf(0));
    const analysis = await mockGenerate.mock.results[0].value;
    mockGenerate.mockResolvedValue({
      ...analysis,
      categories: analysis.categories.map((c: any) => (c.categoryId === 'c-food' ? { ...c, isIncome: true } : c)),
    });
    await click('Analyze My Spending');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Food' })).toBeChecked();
  });

  it('does not discard what another device added since the card was read', async () => {
    await work();
    await reload();
    await open();
    server.draft!.revision += 1;
    await click('Discard draft and start new');
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }));
    });
    expect(server.draft).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Resume draft' })).toBeEnabled();
  });

  it('does not take an account somebody shares for a deleted one', async () => {
    await work();
    await reload();
    mockAccounts.mockResolvedValue([]);
    mockShared.mockResolvedValue([{ id: 'a-save', isClosed: false }]);
    await open({ resume: true });
    expect(mockAccounts).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not open a draft it could not check, and says it is kept', async () => {
    await work();
    await reload();
    mockCategories.mockRejectedValueOnce(new Error('offline'));
    await open({ resume: true });
    expect(screen.getByRole('alert')).toHaveTextContent('The draft is still saved.');
    await click('Try again');
    expect(screen.getByDisplayValue('Household')).toBeInTheDocument();
  });

  it('keeps a draft from another version, and offers only to discard it', async () => {
    await work();
    await reload();
    server.draft!.formatVersion = 99;
    await open({ resume: true });
    expect(screen.getByText(/this version cannot open it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume draft' })).not.toBeInTheDocument();
    expect(server.draft).not.toBeNull();
  });

  it('stops saving over another tab, and opens what that one saved', async () => {
    await work();
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await click('Next: Review');
    await reload();
    await open({ resume: true });
    const theirs = JSON.parse(server.draft!.payload);
    theirs.state.budgetName = 'From the other tab';
    server.draft = { ...server.draft!, sessionId: 'other', revision: 50, payload: JSON.stringify(theirs) };

    await click('Create Budget');
    expect(server.budgets).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent('changed in another tab');
    await click('Open the saved draft');
    expect(screen.getByText('From the other tab')).toBeInTheDocument();
    await click('Create Budget');
    expect(server.budgets).toHaveLength(1);
  });

  it('neither looks for a draft nor keeps one for a delegate', async () => {
    useAuthStore.setState({ actingAsUserId: 'owner-1' });
    await open();
    await click('12 months');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    cleanup();
    const { default: api } = await import('@/lib/api');
    expect(api.get).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('leaves when Back reaches a step an earlier wizard left in the history', async () => {
    await work();
    const earlier = entryOf(2);
    await reload();
    await open({ resume: true });
    await popTo(entryOf(0));
    expect(screen.getByText('Choose a Budget Strategy')).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
    await popTo(earlier);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Choose a Budget Strategy')).toBeInTheDocument();
  });

  it('says a draft that was asked for is gone, and starts no blank one', async () => {
    await open({ resume: true });
    expect(screen.getByRole('alert')).toHaveTextContent('Check your budgets');
    expect(screen.queryByText('Choose a Budget Strategy')).not.toBeInTheDocument();
    await click('Go to Budgets');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('always leaves a way out, sending nothing when told not to save', async () => {
    await open();
    server.failSaves = true;
    await click('12 months');
    await click('Save and exit');
    server.failSaves = false;
    await click('Leave without saving');
    expect(onCancel).toHaveBeenCalledTimes(1);
    cleanup();
    expect(server.draft).toBeNull();
  });

  it('saves before the app reloads itself after an outage', async () => {
    await open();
    server.failSaves = true;
    await click('12 months');
    await act(async () => expect(await readyForAppReload()).toBe('later'));
    server.failSaves = false;
    await act(async () => expect(await readyForAppReload()).toBe('ready'));
    expect(JSON.parse(server.draft!.payload).state.analysisMonths).toBe(12);
    cleanup();
    await expect(readyForAppReload()).resolves.toBe('ready');
  });

  it('stays open when Back would lose what cannot be saved, and says so when a link does', async () => {
    await open();
    await click('12 months');
    server.failSaves = true;
    await popTo(null);
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('not saved');
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(expect.stringContaining('the wizard stayed open'));

    await act(async () => cleanup());
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(expect.stringContaining('changes to your unfinished budget'));
  });

  it('saves and leaves when Back passes the first step', async () => {
    await open();
    await click('12 months');
    await popTo(null);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(server.draft).not.toBeNull();
  });

  it('forgets a Back that is still saving once the person comes forward again', async () => {
    await work();
    const { default: api } = await import('@/lib/api');
    let fail!: () => void;
    vi.mocked(api.put).mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error('timeout')); }));
    const pushed = vi.mocked(window.history.pushState).mock.calls.length;
    await popTo(null);
    await popTo(entryOf(2));
    await act(async () => fail());
    expect(onCancel).not.toHaveBeenCalled();
    expect(window.history.pushState).toHaveBeenCalledTimes(pushed);

    // A Back that fails puts every step it passed back.
    server.failSaves = true;
    await popTo(null);
    expect(vi.mocked(window.history.pushState).mock.calls.slice(pushed).map(([state]) => state.wizardStep)).toEqual([0, 1, 2]);
  });

  describe('a Save and exit that is still waiting for its save', () => {
    /** Clicks it with the save held back; answers the way to let the save end. */
    const holdSave = async () => {
      const { default: api } = await import('@/lib/api');
      await open();
      await click('12 months');
      let end!: { save: () => void; fail: () => void };
      vi.mocked(api.put).mockImplementationOnce((url: string, data: any) => new Promise((resolve, reject) => {
        end = {
          save: () => resolve({ data: { id: url.split('/').pop(), revision: data.revision, updatedAt: '2026-12-29T10:42:00Z' } }),
          fail: () => reject(new Error('timeout')),
        };
      }));
      await click('Save and exit');
      expect(onCancel).not.toHaveBeenCalled();
      return end;
    };

    it('takes nobody off the page they went to meanwhile', async () => {
      const end = await holdSave();
      cleanup();
      await act(async () => end.save());
      expect(onCancel).not.toHaveBeenCalled();
    });

    it('leaves once when Back is pressed as well', async () => {
      const end = await holdSave();
      await popTo(null);
      await act(async () => end.save());
      expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('says once that it stayed open when Back is pressed as well', async () => {
      const end = await holdSave();
      server.failSaves = true;
      await popTo(null);
      await act(async () => end.fail());
      expect(onCancel).not.toHaveBeenCalled();
      expect(vi.mocked(toast.error)).toHaveBeenCalledTimes(1);
    });
  });
});
