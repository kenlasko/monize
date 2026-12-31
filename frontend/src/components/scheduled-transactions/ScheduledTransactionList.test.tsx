import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@/test/render';
import { ScheduledTransactionList } from './ScheduledTransactionList';
import toast from 'react-hot-toast';
import { AxiosError, AxiosHeaders } from 'axios';
import { useDensityStore } from '@/store/densityStore';

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ dateFormat: 'browser', datePattern: 'YYYY-MM-DD', formatDate: (d: string) => d }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number, _c?: string) => `$${n.toFixed(2)}`,
    }),
  };
});
const mockPost = vi.fn().mockResolvedValue({});
const mockSkip = vi.fn().mockResolvedValue({});
const mockDelete = vi.fn().mockResolvedValue({});
const mockGetLoanOccurrences = vi.fn();

vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: {
    post: (...args: any[]) => mockPost(...args),
    skip: (...args: any[]) => mockSkip(...args),
    delete: (...args: any[]) => mockDelete(...args),
    getLoanOccurrences: (...args: any[]) => mockGetLoanOccurrences(...args),
  },
}));

vi.mock('@/lib/errors', () => ({
  getErrorMessage: (_error: unknown, fallback: string) => fallback,
}));

vi.mock('@/lib/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils')>()),
  parseLocalDate: (d: string) => new Date(d + 'T00:00:00'),
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

// Format a local date as YYYY-MM-DD (avoids UTC offset issues with toISOString)
function formatLocalDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Helper to create a future date string
function futureDate(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return formatLocalDate(d);
}

// Helper to create a past date string
function pastDate(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return formatLocalDate(d);
}

// Helper to create today's date string
function todayDate(): string {
  return formatLocalDate(new Date());
}

function createTransaction(overrides: Partial<any> = {}) {
  return {
    id: 's1',
    name: 'Netflix',
    amount: -15.99,
    currencyCode: 'CAD',
    frequency: 'MONTHLY' as const,
    nextDueDate: futureDate(15),
    isActive: true,
    autoPost: false,
    isTransfer: false,
    isSplit: false,
    account: { name: 'Checking' },
    category: null,
    payeeName: null,
    payee: null,
    occurrencesRemaining: null,
    overrideCount: 0,
    nextOverride: null,
    ...overrides,
  } as any;
}

describe('ScheduledTransactionList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // --- Empty state ---
  it('renders empty state', () => {
    render(<ScheduledTransactionList transactions={[]} />);
    expect(screen.getByText('No scheduled transactions')).toBeInTheDocument();
    expect(screen.getByText('Get started by creating a bill or deposit schedule.')).toBeInTheDocument();
  });

  // --- Basic table rendering ---
  it('renders transactions table', () => {
    const transactions = [createTransaction()];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Netflix')).toBeInTheDocument();
  });

  it('renders table headers', () => {
    const transactions = [createTransaction()];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Name / Payee')).toBeInTheDocument();
    expect(screen.getByText('Account')).toBeInTheDocument();
    expect(screen.getByText('Category')).toBeInTheDocument();
    expect(screen.getByText('Amount')).toBeInTheDocument();
    expect(screen.getByText('Schedule')).toBeInTheDocument();
    expect(screen.getByText('Auto-Post')).toBeInTheDocument();
    expect(screen.getByText('Actions')).toBeInTheDocument();
  });

  it('places the Last Paid column between Schedule and Auto-Post', () => {
    render(<ScheduledTransactionList transactions={[createTransaction()]} />);
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent?.replace(/[\u2195\u2191\u2193]/g, '').trim());
    const lastPaid = headers.indexOf('Last Paid');
    expect(lastPaid).toBeGreaterThan(-1);
    expect(headers[lastPaid - 1]).toBe('Schedule');
    expect(headers[lastPaid + 1]).toBe('Auto-Post');
  });

  it('shows the date the schedule last posted under Last Paid', () => {
    const { container } = render(
      <ScheduledTransactionList transactions={[createTransaction({ lastPostedDate: '2026-11-15' })]} />,
    );
    expect(container.querySelector('.ui-sched-last-paid')?.textContent).toBe('2026-11-15');
  });

  it('sorts from every column header and marks the column in force', () => {
    const onSortChange = vi.fn();
    render(
      <ScheduledTransactionList
        transactions={[createTransaction()]}
        sort={{ field: 'lastPaid', direction: 'desc' }}
        onSortChange={onSortChange}
      />,
    );
    const lastPaid = screen.getByRole('columnheader', { name: /Last Paid/ });
    expect(lastPaid).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByRole('columnheader', { name: /Schedule/ })).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(lastPaid);
    expect(onSortChange).toHaveBeenCalledWith('lastPaid');
    for (const label of ['Name / Payee', 'Account', 'Category', 'Amount', 'Schedule', 'Auto-Post']) {
      fireEvent.click(screen.getByRole('columnheader', { name: new RegExp(label) }));
    }
    expect(onSortChange.mock.calls.map(([field]) => field)).toEqual([
      'lastPaid',
      'name',
      'account',
      'category',
      'amount',
      'schedule',
      'autoPost',
    ]);
  });

  it('draws plain column labels when nothing handles a sort', () => {
    render(<ScheduledTransactionList transactions={[createTransaction()]} />);
    for (const header of screen.getAllByRole('columnheader')) {
      expect(header).not.toHaveAttribute('aria-sort');
      expect(header).not.toHaveAttribute('tabindex');
    }
  });

  it('groups same-day rows only while the list runs in date order', () => {
    const due = futureDate(5);
    const rows = [
      createTransaction({ id: 'a', name: 'A', nextDueDate: due }),
      createTransaction({ id: 'b', name: 'B', nextDueDate: due }),
    ];
    const { container, rerender } = render(<ScheduledTransactionList transactions={rows} />);
    expect(container.querySelectorAll('[data-same-day]')).toHaveLength(1);
    rerender(
      <ScheduledTransactionList transactions={rows} sort={{ field: 'name', direction: 'asc' }} />,
    );
    expect(container.querySelectorAll('[data-same-day]')).toHaveLength(0);
  });

  it('shows a dash under Last Paid for a schedule that has never posted', () => {
    const { container } = render(
      <ScheduledTransactionList transactions={[createTransaction({ lastPostedDate: null })]} />,
    );
    expect(container.querySelector('.ui-sched-last-paid')?.textContent).toBe('\u2014');
  });

  it('renders multiple transactions', () => {
    const transactions = [
      createTransaction({ id: 's1', name: 'Netflix' }),
      createTransaction({ id: 's2', name: 'Spotify', amount: -9.99 }),
      createTransaction({ id: 's3', name: 'Salary', amount: 5000 }),
    ];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Netflix')).toBeInTheDocument();
    expect(screen.getByText('Spotify')).toBeInTheDocument();
    expect(screen.getByText('Salary')).toBeInTheDocument();
  });

  // --- Deep-link highlight ---
  it('flashes only the row matching highlightId', () => {
    const transactions = [
      createTransaction({ id: 's1', name: 'Netflix' }),
      createTransaction({ id: 's2', name: 'Spotify' }),
    ];
    const { container } = render(
      <ScheduledTransactionList transactions={transactions} highlightId="s2" />,
    );
    const flashed = container.querySelectorAll('.animate-highlight-flash');
    // The row and its sticky actions cell both carry the flash class.
    expect(flashed.length).toBeGreaterThan(0);
    const flashedRow = container.querySelector('tr.animate-highlight-flash');
    expect(flashedRow?.textContent).toContain('Spotify');
    expect(flashedRow?.textContent).not.toContain('Netflix');
  });

  it('does not flash any row when highlightId is absent', () => {
    const transactions = [createTransaction()];
    const { container } = render(
      <ScheduledTransactionList transactions={transactions} />,
    );
    expect(container.querySelector('.animate-highlight-flash')).toBeNull();
  });

  // --- Inactive transaction styling ---
  it('shows inactive transactions with reduced opacity', () => {
    const transactions = [createTransaction({ isActive: false, name: 'Cancelled Sub' })];
    const { container } = render(<ScheduledTransactionList transactions={transactions} />);
    expect(container.querySelector('.opacity-50')).toBeInTheDocument();
  });

  it('does not show reduced opacity for active transactions', () => {
    const transactions = [createTransaction({ isActive: true })];
    const { container } = render(<ScheduledTransactionList transactions={transactions} />);
    const rows = container.querySelectorAll('tr');
    // header row + data row
    const dataRow = rows[1];
    expect(dataRow?.classList.contains('opacity-50')).toBe(false);
  });

  // --- Amount formatting ---
  it('renders negative amounts with red color', () => {
    const transactions = [createTransaction({ amount: -25.50 })];
    render(<ScheduledTransactionList transactions={transactions} />);
    const amountEl = screen.getByText('-$25.50');
    expect(amountEl).toBeInTheDocument();
    expect(amountEl.className).toContain('text-red');
  });

  it('renders positive amounts with green color', () => {
    const transactions = [createTransaction({ amount: 1000 })];
    render(<ScheduledTransactionList transactions={transactions} />);
    const amountEl = screen.getByText('+$1000.00');
    expect(amountEl).toBeInTheDocument();
    expect(amountEl.className).toContain('text-green');
  });

  it('renders dash for null amount', () => {
    const transactions = [createTransaction({ amount: null })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Should render a dash character
    const dashes = screen.getAllByText('\u2014');
    expect(dashes.length).toBeGreaterThan(0);
  });

  // --- Override amount display ---
  it('shows override amount with strikethrough original when amounts differ', () => {
    const transactions = [createTransaction({
      amount: -15.99,
      nextOverride: { amount: -19.99, overrideDate: null },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Both amounts should be displayed
    expect(screen.getByText('-$15.99')).toBeInTheDocument();
    expect(screen.getByText('-$19.99')).toBeInTheDocument();
  });

  it("shows a paycheque's own next amount, its yearly deductions applied, with nothing struck through", () => {
    const paycheque = { amount: 5000, effectiveAmount: 5000, nextOccurrenceAmount: 4350 };
    const moved = { amount: null, effectiveAmount: 5000, overrideDate: '2027-01-15' };
    const { unmount } = render(<ScheduledTransactionList transactions={[createTransaction(paycheque)]} />);
    expect(screen.getByText('+$4350.00')).toBeInTheDocument();
    expect(screen.queryByText('+$5000.00')).not.toBeInTheDocument();
    unmount();
    // Moved to another day, not re-priced: still nobody's edit of the amount.
    render(<ScheduledTransactionList transactions={[createTransaction({ ...paycheque, nextOverride: moved })]} />);
    expect(screen.getByText('+$4350.00')).toBeInTheDocument();
    expect(screen.queryByText('+$5000.00')).not.toBeInTheDocument();
  });

  // Issue #1247: an investment schedule's amount column is the server's
  // effective amount -- what the occurrence would post today, in the settlement
  // currency -- not the persisted `amount` (the security-currency cash impact)
  // and not a locally recomputed pre-FX figure.
  it("shows the server's effective amount for an investment schedule", () => {
    const transactions = [createTransaction({
      isInvestment: true,
      investmentAction: 'BUY',
      investmentQuantity: 10,
      investmentPrice: 100,
      investmentCommission: 0,
      // 10 x 100 in the security's currency, pinned at 1.50 when it was EUR.
      amount: -1000,
      currencyCode: 'CAD',
      // The security is USD now, and USD -> CAD resolves at 1.35.
      effectiveAmount: -1350,
      effectiveAmountComplete: true,
      effectiveCurrencyCode: 'CAD',
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('-$1350.00')).toBeInTheDocument();
    // Neither the pre-FX impact nor the figure the stale 1.50 would have given.
    expect(screen.queryByText('-$1000.00')).not.toBeInTheDocument();
    expect(screen.queryByText('-$1500.00')).not.toBeInTheDocument();
  });

  it('renders an unavailable marker when the effective amount is unknown', () => {
    const transactions = [createTransaction({
      isInvestment: true,
      investmentAction: 'BUY',
      investmentQuantity: 10,
      investmentPrice: 100,
      amount: -1000,
      currencyCode: 'CAD',
      effectiveAmount: null,
      effectiveAmountComplete: false,
      effectiveCurrencyCode: 'CAD',
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Not the stale stored figure, at either rate, and not a measured zero.
    expect(screen.queryByText('-$1000.00')).not.toBeInTheDocument();
    expect(screen.queryByText('-$1500.00')).not.toBeInTheDocument();
    expect(screen.queryByText('-$0.00')).not.toBeInTheDocument();
  });

  it('shows base vs override amount for an investment override that changes quantity', () => {
    const transactions = [createTransaction({
      isInvestment: true,
      investmentAction: 'BUY',
      investmentQuantity: 10,
      investmentPrice: 100,
      investmentCommission: 0,
      amount: -1000,
      effectiveAmount: -1000,
      effectiveAmountComplete: true,
      effectiveCurrencyCode: 'CAD',
      nextOverride: {
        amount: null,
        overrideDate: null,
        investmentQuantity: 5,
        investmentPrice: 100,
        investmentTotalAmount: null,
        effectiveAmount: -500,
        effectiveAmountComplete: true,
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Base 10 * 100 = -1000; override 5 * 100 = -500
    expect(screen.getByText('-$1000.00')).toBeInTheDocument();
    expect(screen.getByText('-$500.00')).toBeInTheDocument();
  });

  it('shows base vs override amount for a DIVIDEND override that changes total', () => {
    const transactions = [createTransaction({
      isInvestment: true,
      investmentAction: 'DIVIDEND',
      investmentQuantity: null,
      investmentPrice: null,
      investmentTotalAmount: 50,
      investmentCommission: 0,
      amount: 50,
      effectiveAmount: 50,
      effectiveAmountComplete: true,
      effectiveCurrencyCode: 'CAD',
      nextOverride: {
        amount: null,
        overrideDate: null,
        investmentQuantity: null,
        investmentPrice: null,
        investmentTotalAmount: 125,
        effectiveAmount: 125,
        effectiveAmountComplete: true,
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('+$50.00')).toBeInTheDocument();
    expect(screen.getByText('+$125.00')).toBeInTheDocument();
  });

  it('does not strike through when the investment override matches the base values', () => {
    const transactions = [createTransaction({
      isInvestment: true,
      investmentAction: 'BUY',
      investmentQuantity: 10,
      investmentPrice: 100,
      investmentCommission: 0,
      amount: -1000,
      effectiveAmount: -1000,
      effectiveAmountComplete: true,
      effectiveCurrencyCode: 'CAD',
      nextOverride: {
        amount: null,
        overrideDate: null,
        investmentQuantity: 10,
        investmentPrice: 100,
        investmentTotalAmount: null,
        effectiveAmount: -1000,
        effectiveAmountComplete: true,
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('-$1000.00')).toBeInTheDocument();
    // Only one occurrence -- no strikethrough sibling
    expect(screen.queryAllByText('-$1000.00').length).toBe(1);
  });

  // --- Account name display ---
  it('displays account name', () => {
    const transactions = [createTransaction({ account: { name: 'Main Checking' } })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Main Checking')).toBeInTheDocument();
  });

  // --- Category display ---
  it('displays category name for categorized transaction', () => {
    const transactions = [createTransaction({
      category: { name: 'Entertainment', color: '#ff0000' },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Entertainment')).toBeInTheDocument();
  });

  it('keeps the category pill to the width of its text inside a column that may be cut', () => {
    render(<ScheduledTransactionList transactions={[createTransaction({ category: { name: 'Housing', color: null } })]} />);
    const pill = screen.getByTitle('Housing');
    expect(pill).toHaveClass('max-w-full');
    // A grid stretches its item to the track unless told not to.
    expect(pill.closest('td > div')).toHaveClass('justify-items-start');
  });

  it('names the whole "Parent: Child" path when the page supplies the label map', () => {
    const transactions = [createTransaction({
      category: { id: 'c1', name: 'Groceries', color: '#ff0000' },
    })];
    render(
      <ScheduledTransactionList
        transactions={transactions}
        categoryLabelMap={new Map([['c1', 'Food: Groceries']])}
      />,
    );
    expect(screen.getByText('Food: Groceries')).toBeInTheDocument();
    expect(screen.queryByText('Groceries')).not.toBeInTheDocument();
  });

  it('falls back to the category own name when the map has no entry for it', () => {
    const transactions = [createTransaction({
      category: { id: 'c1', name: 'Groceries', color: '#ff0000' },
    })];
    render(<ScheduledTransactionList transactions={transactions} categoryLabelMap={new Map()} />);
    expect(screen.getByText('Groceries')).toBeInTheDocument();
  });

  it('draws the account mark ahead of the account name', () => {
    const transactions = [createTransaction({
      account: { id: 'a1', name: 'Main Checking', accountType: 'CHEQUING' } as any,
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    const name = screen.getByText('Main Checking');
    expect(name.previousElementSibling?.querySelector('svg')).not.toBeNull();
  });

  it('displays Transfer badge for transfer transactions', () => {
    const transactions = [createTransaction({
      isTransfer: true,
      transferAccount: { name: 'Savings' },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Transfer')).toBeInTheDocument();
  });

  it('displays Split badge for split transactions', () => {
    const transactions = [createTransaction({
      isSplit: true,
      splits: [
        { category: { name: 'Cat1' } },
        { category: { name: 'Cat2' } },
      ],
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Split (2)')).toBeInTheDocument();
  });

  describe('split tooltip', () => {
    const splitButton = () => screen.getByRole('button', { name: /^Next occurrence:/ });

    it("lists the next occurrence's lines, each with its amount, one per row", () => {
      const transactions = [createTransaction({
        isSplit: true,
        splits: [
          { categoryId: 'c1', category: { id: 'c1', name: 'Groceries' }, transferAccountId: null, amount: -60, memo: null },
          { categoryId: null, category: null, transferAccountId: 'a1', transferAccount: { id: 'a1', name: 'Savings' }, amount: -40, memo: 'Rainy day' },
        ],
      })];
      render(
        <ScheduledTransactionList
          transactions={transactions}
          categoryLabelMap={new Map([['c1', 'Food: Groceries']])}
        />,
      );
      expect(splitButton()).toHaveAttribute(
        'aria-label',
        'Next occurrence: 2 split lines\nFood: Groceries: $-60.00\n\u2192 Savings: $-40.00 (Rainy day)',
      );
      // The browser's own comma-joined title is gone: the tooltip says it.
      expect(screen.getByText('Split (2)').closest('[title]')).toBeNull();
    });

    it("lists an override's own lines, naming their accounts from the page", () => {
      const transactions = [createTransaction({
        isSplit: true,
        splits: [
          { categoryId: 'c1', category: { id: 'c1', name: 'Groceries' }, transferAccountId: null, amount: -60, memo: null },
          { categoryId: 'c2', category: { id: 'c2', name: 'Dining' }, transferAccountId: null, amount: -40, memo: null },
        ],
        nextOverride: {
          isSplit: true,
          splits: [
            { categoryId: 'c1', transferAccountId: null, amount: -70, memo: null },
            { categoryId: null, transferAccountId: 'a2', amount: -30, memo: null },
          ],
        },
      })];
      render(
        <ScheduledTransactionList
          transactions={transactions}
          categoryLabelMap={new Map([['c1', 'Food: Groceries']])}
          accountNameMap={new Map([['a2', 'Vacation']])}
        />,
      );
      expect(splitButton()).toHaveAttribute(
        'aria-label',
        'Next occurrence: 2 split lines\nFood: Groceries: $-70.00\n\u2192 Vacation: $-30.00',
      );
    });

    it('says when the next occurrence was edited to post unsplit', () => {
      const transactions = [createTransaction({
        isSplit: true,
        splits: [{ categoryId: 'c1', category: { id: 'c1', name: 'Groceries' }, amount: -60, memo: null }],
        nextOverride: { isSplit: false, splits: null },
      })];
      render(<ScheduledTransactionList transactions={transactions} />);
      expect(
        screen.getByRole('button', { name: /^The next occurrence is not split/ }),
      ).toBeInTheDocument();
    });

    const loanBill = () => createTransaction({
      amount: -584.59,
      nextDueDate: '2027-01-03',
      updatedAt: 'rev-1',
      isSplit: true,
      splits: [
        { categoryId: null, category: null, transferAccountId: 'loan-1', transferAccount: { id: 'loan-1', name: 'Mortgage', accountType: 'MORTGAGE' }, amount: -167.92, memo: 'Principal' },
        { categoryId: 'ci', category: { id: 'ci', name: 'Interest' }, transferAccountId: null, amount: -416.67, memo: 'Interest' },
      ],
    });
    const pricedProjection = {
      scheduledTransactionId: 's1',
      loanAccountId: 'loan-1',
      status: 'priced',
      currencyCode: 'CAD',
      occurrences: [{
        originalDate: '2027-01-03', dueDate: '2027-01-03', overrideId: null,
        amount: 584.59, principal: 186.9, interest: 397.69, extraPrincipal: 0,
        annualRate: 4.5, debtBefore: 99494.13, complete: true, missing: null,
      }],
    };

    it("asks for a loan bill's payment when opened, and shows the server's principal and interest", async () => {
      mockGetLoanOccurrences.mockResolvedValue(pricedProjection);
      render(<ScheduledTransactionList transactions={[loanBill()]} />);
      expect(mockGetLoanOccurrences).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.pointerEnter(splitButton(), { pointerType: 'mouse' });
      });
      expect(mockGetLoanOccurrences).toHaveBeenCalledWith('s1', 1);
      expect(splitButton()).toHaveAttribute(
        'aria-label',
        'Next occurrence: 2 split lines\n\u2192 Mortgage: $-186.90 (Principal)\nInterest: $-397.69 (Interest)\nThis payment: $-584.59',
      );

      // An answer is kept for its occurrence; opening again asks nothing.
      await act(async () => {
        fireEvent.pointerLeave(splitButton(), { pointerType: 'mouse' });
        fireEvent.pointerEnter(splitButton(), { pointerType: 'mouse' });
      });
      expect(mockGetLoanOccurrences).toHaveBeenCalledTimes(1);
    });

    it("says a failed loan request failed, never shows the template's figures, and asks again", async () => {
      mockGetLoanOccurrences.mockRejectedValueOnce(new Error('offline'));
      render(<ScheduledTransactionList transactions={[loanBill()]} />);
      await act(async () => {
        fireEvent.pointerEnter(splitButton(), { pointerType: 'mouse' });
      });
      const label = splitButton().getAttribute('aria-label') ?? '';
      expect(label).toContain('could not be loaded');
      expect(label).not.toContain('-167.92');
      expect(label).toContain('Mortgage: amount unknown (Principal)');

      mockGetLoanOccurrences.mockResolvedValueOnce(pricedProjection);
      await act(async () => {
        fireEvent.pointerLeave(splitButton(), { pointerType: 'mouse' });
        fireEvent.pointerEnter(splitButton(), { pointerType: 'mouse' });
      });
      expect(mockGetLoanOccurrences).toHaveBeenCalledTimes(2);
      expect(splitButton().getAttribute('aria-label')).toContain('This payment: $-584.59');
    });

    it('names what is missing when the payment cannot be worked out', async () => {
      mockGetLoanOccurrences.mockResolvedValue({
        ...pricedProjection,
        occurrences: [{
          ...pricedProjection.occurrences[0],
          amount: null, principal: null, interest: null,
          missing: { kind: 'rate', date: '2027-01-03' },
        }],
      });
      render(<ScheduledTransactionList transactions={[loanBill()]} />);
      await act(async () => {
        fireEvent.pointerEnter(splitButton(), { pointerType: 'mouse' });
      });
      expect(splitButton().getAttribute('aria-label')).toContain(
        "This payment's principal and interest cannot be worked out. No interest rate is recorded for 2027-01-03.",
      );
    });
  });

  it('displays dash when transaction has no category', () => {
    const transactions = [createTransaction({ category: null })];
    render(<ScheduledTransactionList transactions={transactions} />);
    const dashes = screen.getAllByText('\u2014');
    expect(dashes.length).toBeGreaterThan(0);
  });

  // --- Frequency display ---
  it('displays frequency label', () => {
    const transactions = [createTransaction({ frequency: 'MONTHLY' })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Monthly')).toBeInTheDocument();
  });

  it('displays weekly frequency label', () => {
    const transactions = [createTransaction({ frequency: 'WEEKLY' })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Weekly')).toBeInTheDocument();
  });

  it('describes a Custom schedule by its rule rather than the word Custom', () => {
    const transactions = [
      createTransaction({
        frequency: 'CUSTOM',
        customRecurrence: { unit: 'WEEK', interval: 1, weekdays: [1, 3, 5], weekStartsOn: 1 },
      }),
    ];
    render(<ScheduledTransactionList transactions={transactions} />);
    // The desktop schedule cell and the phone line under the name.
    expect(screen.getAllByText(/Every week on Mon, Wed, and Fri/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Custom')).not.toBeInTheDocument();
  });

  it('falls back to the word Custom for a Custom schedule without a usable rule', () => {
    const transactions = [createTransaction({ frequency: 'CUSTOM', customRecurrence: null })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getAllByText(/Custom/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/frequency\.CUSTOM/)).not.toBeInTheDocument();
  });

  it('displays occurrences remaining count', () => {
    const transactions = [createTransaction({ occurrencesRemaining: 5 })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText(/5 left/)).toBeInTheDocument();
  });

  // --- Override count display ---
  it('displays override count badge when overrides exist', () => {
    const transactions = [createTransaction({ overrideCount: 3 })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('3 modified')).toBeInTheDocument();
  });

  it('does not display override badge when count is 0', () => {
    const transactions = [createTransaction({ overrideCount: 0 })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByText(/modified/)).not.toBeInTheDocument();
  });

  // --- Payee display ---
  it('shows payee name below transaction name when different from name', () => {
    const transactions = [createTransaction({
      name: 'Monthly Rent',
      payeeName: 'Landlord Corp',
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Monthly Rent')).toBeInTheDocument();
    expect(screen.getByText('Landlord Corp')).toBeInTheDocument();
  });

  it('does not show payee when payee name matches transaction name', () => {
    const transactions = [createTransaction({
      name: 'Netflix',
      payeeName: 'Netflix',
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Netflix should appear once (the name), not twice (name + payee)
    const elements = screen.getAllByText('Netflix');
    expect(elements.length).toBe(1);
  });

  // --- Auto-post display ---
  it("marks a manual bill whose next occurrence posts itself, with the date in its help", () => {
    const transactions = [
      createTransaction({ autoPost: false, nextOccurrenceAutoPosts: true, nextDueDate: '2026-12-01' }),
    ];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Next on')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /The occurrence on 2026-12-01 posts automatically/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText('On')).not.toBeInTheDocument();
  });

  it('marks an auto-posting bill whose next occurrence is left for a person', () => {
    const transactions = [
      createTransaction({ autoPost: true, nextOccurrenceAutoPosts: false, nextDueDate: '2026-12-01' }),
    ];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Next off')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /The occurrence on 2026-12-01 is left for you to post/ }),
    ).toBeInTheDocument();
  });

  it('keeps the plain marker when the next occurrence follows the bill', () => {
    render(
      <ScheduledTransactionList
        transactions={[createTransaction({ autoPost: true, nextOccurrenceAutoPosts: true })]}
      />,
    );
    expect(screen.getByText('On')).toBeInTheDocument();
    expect(screen.queryByText('Next off')).not.toBeInTheDocument();
  });

  it('shows no auto-post chip for an estimated bill, whatever its legacy flag says', () => {
    render(
      <ScheduledTransactionList
        transactions={[
          createTransaction({ autoPost: true, amountIsEstimated: true, nextOccurrenceAutoPosts: false }),
        ]}
      />,
    );
    expect(screen.queryByText('On')).not.toBeInTheDocument();
    expect(screen.queryByText('Next off')).not.toBeInTheDocument();
  });

  it("shows an inactive bill's own setting, not a next-occurrence marker", () => {
    render(
      <ScheduledTransactionList
        transactions={[createTransaction({ autoPost: true, isActive: false, nextOccurrenceAutoPosts: false })]}
      />,
    );
    expect(screen.getByText('On')).toBeInTheDocument();
    expect(screen.queryByText('Next off')).not.toBeInTheDocument();
  });

  it('shows On badge when autoPost is true', () => {
    const transactions = [createTransaction({ autoPost: true })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('On')).toBeInTheDocument();
    // The column's own name says what "On" means ("Auto-Post: On"), in both
    // layouts; the chip no longer carries a hover-only `title` for it.
    expect(screen.getByText('On')).not.toHaveAttribute('title');
    expect(screen.getByText('Auto-Post')).toBeInTheDocument();
  });

  it('explains a re-priced next occurrence beside its amount, not in a title', () => {
    const transactions = [createTransaction({
      amount: -15.99,
      nextOverride: { amount: -19.99, overrideDate: null },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByRole('button', { name: 'Modified for next occurrence' })).toBeInTheDocument();
    expect(document.querySelector('[title="Modified for next occurrence"]')).toBeNull();
  });

  // Issue #2096: the next occurrence's estimate is labelled as one, with where
  // it comes from behind the info button.
  it('labels an estimated amount and says where it comes from', () => {
    const transactions = [createTransaction({
      amount: -999,
      effectiveAmount: -180,
      effectiveAmountComplete: true,
      amountIsEstimated: true,
      payeeName: 'Gas Co',
      amountEstimate: {
        status: 'estimated',
        currencyCode: 'CAD',
        months: {},
        paymentCount: 9,
        latestPaymentDate: '2025-02-10',
        growthRate: null,
        historyMonths: 24,
        missingPair: null,
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getAllByText('Estimated').length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole('button', { name: /Estimated from 9 payments/ }).length,
    ).toBeGreaterThan(0);
  });

  it('says only where the estimate comes from when the payment count is withheld', () => {
    const transactions = [createTransaction({
      amountIsEstimated: true,
      effectiveAmount: -180,
      effectiveAmountComplete: true,
      amountEstimate: {
        status: 'estimated',
        currencyCode: 'CAD',
        months: {},
        paymentCount: null,
        latestPaymentDate: null,
        growthRate: null,
        historyMonths: 24,
        missingPair: null,
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(
      screen.getAllByRole('button', {
        name: "Estimated from the payee and category's payment history.",
      }).length,
    ).toBeGreaterThan(0);
  });

  // Issue #2164: an estimated transfer names its destination, and says when
  // what that account owes raised the next payment.
  it("says an estimated transfer's next payment was raised to what its destination owes", () => {
    const transactions = [createTransaction({
      isTransfer: true,
      transferAccountId: 'card-1',
      transferAccount: { id: 'card-1', name: 'Visa' } as never,
      nextDueDate: '2025-02-26',
      amountIsEstimated: true,
      effectiveAmount: -2700,
      effectiveAmountComplete: true,
      amountEstimate: {
        status: 'estimated',
        currencyCode: 'CAD',
        months: { '2025-02': { amount: -2000, basis: 'recent' } },
        paymentCount: null,
        latestPaymentDate: null,
        growthRate: null,
        historyMonths: 24,
        missingPair: null,
        floors: [
          {
            after: '2025-02-05',
            through: '2025-03-05',
            months: { '2025-02': { amount: -2700, basis: 'balance' } },
          },
        ],
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(
      screen.getAllByRole('button', {
        name: 'Estimated from the history of transfers to Visa. Raised to cover what Visa owes for this payment.',
      }).length,
    ).toBeGreaterThan(0);
  });

  it("says an estimated transfer's payment holds the spending still expected this cycle", () => {
    const transactions = [createTransaction({
      isTransfer: true,
      transferAccountId: 'card-1',
      transferAccount: { id: 'card-1', name: 'Visa' } as never,
      nextDueDate: '2025-02-26',
      amountIsEstimated: true,
      effectiveAmount: -3400,
      effectiveAmountComplete: true,
      amountEstimate: {
        status: 'estimated',
        currencyCode: 'CAD',
        months: { '2025-02': { amount: -2000, basis: 'recent' } },
        paymentCount: null,
        latestPaymentDate: null,
        growthRate: null,
        historyMonths: 24,
        missingPair: null,
        floors: [
          {
            after: '2025-02-05',
            through: '2025-03-05',
            months: { '2025-02': { amount: -3400, basis: 'projected' } },
          },
        ],
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(
      screen.getAllByRole('button', {
        name: 'Estimated from the history of transfers to Visa. Raised to cover what Visa has charged this cycle plus the spending expected before its statement closes.',
      }).length,
    ).toBeGreaterThan(0);
  });

  it('shows a moved occurrence at its own month estimate, not as modified', () => {
    const transactions = [createTransaction({
      amountIsEstimated: true,
      effectiveAmount: -242,
      effectiveAmountComplete: true,
      nextOverride: {
        amount: null,
        isSplit: null,
        overrideDate: '2026-11-28',
        effectiveAmount: -180,
        effectiveAmountComplete: true,
      },
      amountEstimate: null,
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByRole('button', { name: 'Modified for next occurrence' })).toBeNull();
    expect(screen.getAllByText('Estimated').length).toBeGreaterThan(0);
  });

  it('does not label an amount an override states', () => {
    const transactions = [createTransaction({
      amountIsEstimated: true,
      nextOverride: { amount: -250, overrideDate: null },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByText('Estimated')).not.toBeInTheDocument();
  });

  it('shows dash when autoPost is false', () => {
    const transactions = [createTransaction({ autoPost: false })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // There should be dashes (from autoPost and possibly category)
    const dashes = screen.getAllByText('\u2014');
    expect(dashes.length).toBeGreaterThan(0);
  });

  // --- Due date status badges ---
  it('shows Overdue badge for past due transactions', () => {
    const transactions = [createTransaction({ nextDueDate: pastDate(3) })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Badge appears in both mobile and desktop layout
    const badges = screen.getAllByText('Overdue');
    expect(badges.length).toBeGreaterThanOrEqual(1);
  });

  it('shows Due Today badge for transactions due today', () => {
    const transactions = [createTransaction({ nextDueDate: todayDate() })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Badge appears in both mobile and desktop layout
    const badges = screen.getAllByText('Due Today');
    expect(badges.length).toBeGreaterThanOrEqual(1);
  });

  it('shows Due Soon badge for transactions due within 7 days', () => {
    const transactions = [createTransaction({ nextDueDate: futureDate(3) })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Badge appears in both mobile and desktop layout
    const badges = screen.getAllByText('Due Soon');
    expect(badges.length).toBeGreaterThanOrEqual(1);
  });

  it('does not show due date badge for transactions due far in the future', () => {
    const transactions = [createTransaction({ nextDueDate: futureDate(30) })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByText('Overdue')).not.toBeInTheDocument();
    expect(screen.queryByText('Due Today')).not.toBeInTheDocument();
    expect(screen.queryByText('Due Soon')).not.toBeInTheDocument();
  });

  // --- Override date display ---
  it('shows override date with strikethrough when override date differs from next due date', () => {
    const transactions = [createTransaction({
      nextDueDate: '2025-03-01',
      nextOverride: {
        overrideDate: '2025-03-05',
        amount: -15.99,
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Both dates should be shown
    expect(screen.getByText('2025-03-01')).toBeInTheDocument();
    // What the pair means is an InfoTooltip a phone and a keyboard reach, not a
    // hover-only `title` on the date.
    expect(screen.getByText('2025-03-05')).not.toHaveAttribute('title');
    expect(
      screen.getByRole('button', { name: 'Date modified for this occurrence' }),
    ).toBeInTheDocument();
  });

  // --- Action buttons ---
  it('shows post button for active transactions', () => {
    const transactions = [createTransaction({ isActive: true })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByTitle('Post Transaction')).toBeInTheDocument();
  });

  it('shows skip button for active recurring transactions', () => {
    const transactions = [createTransaction({ isActive: true, frequency: 'MONTHLY' })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByTitle('Skip Occurrence')).toBeInTheDocument();
  });

  it('does not show skip button for ONCE frequency transactions', () => {
    const transactions = [createTransaction({ isActive: true, frequency: 'ONCE' })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByTitle('Skip Occurrence')).not.toBeInTheDocument();
  });

  it('shows delete button for all transactions', () => {
    const transactions = [createTransaction()];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByTitle('Delete')).toBeInTheDocument();
  });

  it('shows edit schedule button when onEdit is provided', () => {
    const onEdit = vi.fn();
    const transactions = [createTransaction()];
    render(<ScheduledTransactionList transactions={transactions} onEdit={onEdit} />);
    expect(screen.getByTitle('Edit Schedule')).toBeInTheDocument();
  });

  it('does not show edit schedule button when onEdit is not provided', () => {
    const transactions = [createTransaction()];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByTitle('Edit Schedule')).not.toBeInTheDocument();
  });

  it('shows edit occurrence button when onEditOccurrence is provided and transaction is active', () => {
    const onEditOccurrence = vi.fn();
    const transactions = [createTransaction({ isActive: true })];
    render(<ScheduledTransactionList transactions={transactions} onEditOccurrence={onEditOccurrence} />);
    expect(screen.getByTitle('Edit Occurrence')).toBeInTheDocument();
  });

  it('does not show edit occurrence button for inactive transactions', () => {
    const onEditOccurrence = vi.fn();
    const transactions = [createTransaction({ isActive: false })];
    render(<ScheduledTransactionList transactions={transactions} onEditOccurrence={onEditOccurrence} />);
    expect(screen.queryByTitle('Edit Occurrence')).not.toBeInTheDocument();
  });

  it('does not show post and skip buttons for inactive transactions', () => {
    const transactions = [createTransaction({ isActive: false })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByTitle('Post Transaction')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Skip Occurrence')).not.toBeInTheDocument();
  });

  // --- Edit button click ---
  it('calls onEdit when edit button is clicked', () => {
    const onEdit = vi.fn();
    const transaction = createTransaction();
    render(<ScheduledTransactionList transactions={[transaction]} onEdit={onEdit} />);

    fireEvent.click(screen.getByTitle('Edit Schedule'));
    expect(onEdit).toHaveBeenCalledWith(transaction);
  });

  it('calls onEdit when row is clicked', () => {
    const onEdit = vi.fn();
    const transaction = createTransaction();
    render(<ScheduledTransactionList transactions={[transaction]} onEdit={onEdit} />);

    // Click on the transaction name (which is inside the row)
    fireEvent.click(screen.getByText('Netflix'));
    expect(onEdit).toHaveBeenCalledWith(transaction);
  });

  it('calls onEditOccurrence when edit occurrence button is clicked', () => {
    const onEditOccurrence = vi.fn();
    const transaction = createTransaction({ isActive: true });
    render(<ScheduledTransactionList transactions={[transaction]} onEditOccurrence={onEditOccurrence} />);

    fireEvent.click(screen.getByTitle('Edit Occurrence'));
    expect(onEditOccurrence).toHaveBeenCalledWith(transaction);
  });

  // --- Delete with confirmation ---
  it('opens confirm dialog when delete button is clicked', () => {
    const transactions = [createTransaction()];
    render(<ScheduledTransactionList transactions={transactions} />);

    fireEvent.click(screen.getByTitle('Delete'));

    // Confirm dialog should appear
    expect(screen.getByText('Delete Scheduled Transaction')).toBeInTheDocument();
    expect(screen.getByText(/Are you sure you want to delete/)).toBeInTheDocument();
  });

  it('calls delete API when confirming deletion', async () => {
    const onRefresh = vi.fn();
    const transaction = createTransaction();
    render(<ScheduledTransactionList transactions={[transaction]} onRefresh={onRefresh} />);

    // Click delete
    fireEvent.click(screen.getByTitle('Delete'));

    // Confirm
    fireEvent.click(screen.getByText('Delete'));

    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith(transaction.id);
    });

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Scheduled transaction deleted');
    });

    await waitFor(() => {
      expect(onRefresh).toHaveBeenCalled();
    });
  });

  it('closes confirm dialog when cancel is clicked', () => {
    const transactions = [createTransaction()];
    render(<ScheduledTransactionList transactions={transactions} />);

    // Click delete to open dialog
    fireEvent.click(screen.getByTitle('Delete'));
    expect(screen.getByText('Delete Scheduled Transaction')).toBeInTheDocument();

    // Click Cancel
    fireEvent.click(screen.getByText('Cancel'));

    // Dialog should be closed
    expect(screen.queryByText('Delete Scheduled Transaction')).not.toBeInTheDocument();
  });

  it('shows error toast when deletion fails', async () => {
    mockDelete.mockRejectedValueOnce(new Error('Delete failed'));
    const transaction = createTransaction();
    render(<ScheduledTransactionList transactions={[transaction]} />);

    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByText('Delete'));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to delete');
    });
  });

  it('does not refresh the list when an action fails', async () => {
    // A refetch is a claim that the ledger moved. Before the row actions were
    // extracted, the rejected `await` skipped `onRefresh` by leaving the try
    // block; now `runScheduledAction` reports the outcome and the caller checks
    // it, so the invariant lives in a returned boolean nothing was asserting.
    mockDelete.mockRejectedValueOnce(new Error('Delete failed'));
    const onRefresh = vi.fn();
    render(<ScheduledTransactionList transactions={[createTransaction()]} onRefresh={onRefresh} />);

    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByText('Delete'));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to delete');
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  // --- Post with confirmation ---
  it('opens confirm dialog when post button is clicked (no onPost prop)', () => {
    const transactions = [createTransaction()];
    render(<ScheduledTransactionList transactions={transactions} />);

    fireEvent.click(screen.getByTitle('Post Transaction'));

    expect(screen.getByText('Post Transaction')).toBeInTheDocument();
    expect(screen.getByText(/Post "Netflix"/)).toBeInTheDocument();
  });

  it('calls post API when confirming post', async () => {
    const onRefresh = vi.fn();
    const transaction = createTransaction();
    render(<ScheduledTransactionList transactions={[transaction]} onRefresh={onRefresh} />);

    fireEvent.click(screen.getByTitle('Post Transaction'));
    fireEvent.click(screen.getByText('Post'));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(transaction.id, {
        expectedOccurrenceDate: transaction.nextDueDate,
        expectedOverrideId: null,
      });
    });

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Transaction posted');
    });
  });

  it('calls onPost instead of confirm dialog when onPost prop is provided', () => {
    const onPost = vi.fn();
    const transaction = createTransaction();
    render(<ScheduledTransactionList transactions={[transaction]} onPost={onPost} />);

    fireEvent.click(screen.getByTitle('Post Transaction'));

    // onPost should be called directly, not opening confirm dialog
    expect(onPost).toHaveBeenCalledWith(transaction);
    expect(screen.queryByText('Post Transaction')).not.toBeInTheDocument();
  });

  it('shows error toast when post fails', async () => {
    mockPost.mockRejectedValueOnce(new Error('Post failed'));
    const transaction = createTransaction();
    render(<ScheduledTransactionList transactions={[transaction]} />);

    fireEvent.click(screen.getByTitle('Post Transaction'));
    fireEvent.click(screen.getByText('Post'));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to post transaction');
    });
  });

  // --- Skip with confirmation ---
  it('opens confirm dialog when skip button is clicked', () => {
    const transactions = [createTransaction({ frequency: 'MONTHLY' })];
    render(<ScheduledTransactionList transactions={transactions} />);

    fireEvent.click(screen.getByTitle('Skip Occurrence'));

    expect(screen.getByText('Skip Occurrence')).toBeInTheDocument();
    expect(screen.getByText(/Skip this occurrence of "Netflix"/)).toBeInTheDocument();
  });

  it('calls skip API when confirming skip', async () => {
    const onRefresh = vi.fn();
    const transaction = createTransaction({ frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} onRefresh={onRefresh} />);

    fireEvent.click(screen.getByTitle('Skip Occurrence'));
    fireEvent.click(screen.getByText('Skip'));

    await waitFor(() => {
      expect(mockSkip).toHaveBeenCalledWith(transaction.id, {
        expectedOccurrenceDate: transaction.nextDueDate,
        expectedOverrideId: null,
      });
    });

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Occurrence skipped');
    });
  });

  it('shows error toast when skip fails', async () => {
    mockSkip.mockRejectedValueOnce(new Error('Skip failed'));
    const transaction = createTransaction({ frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    fireEvent.click(screen.getByTitle('Skip Occurrence'));
    fireEvent.click(screen.getByText('Skip'));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to skip occurrence');
    });
  });

  // --- The occurrence pin and a stale row (A26-S08-01) ---
  const conflict = (message: string) =>
    new AxiosError('Conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      statusText: 'Conflict',
      data: { message },
      headers: {},
      config: { headers: new AxiosHeaders() },
    });

  it('posts the override date and id when an override moved the occurrence', async () => {
    const slot = futureDate(15);
    const moved = futureDate(18);
    const transaction = createTransaction({
      nextDueDate: slot,
      nextOverride: { id: 'ovr-1', originalDate: slot, overrideDate: moved },
    });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    fireEvent.click(screen.getByTitle('Post Transaction'));
    fireEvent.click(screen.getByText('Post'));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('s1', {
        expectedOccurrenceDate: moved,
        expectedOverrideId: 'ovr-1',
      });
    });
  });

  it('skips with the override date and id when an override moved the occurrence', async () => {
    const slot = futureDate(15);
    const moved = futureDate(18);
    const transaction = createTransaction({
      nextDueDate: slot,
      nextOverride: { id: 'ovr-1', originalDate: slot, overrideDate: moved },
    });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    fireEvent.click(screen.getByTitle('Skip Occurrence'));
    fireEvent.click(screen.getByText('Skip'));

    await waitFor(() => {
      expect(mockSkip).toHaveBeenCalledWith('s1', {
        expectedOccurrenceDate: moved,
        expectedOverrideId: 'ovr-1',
      });
    });
  });

  it('refreshes the stale list when the server refuses a post with 409, and still shows the error', async () => {
    mockPost.mockRejectedValueOnce(conflict('changed'));
    const onRefresh = vi.fn();
    render(<ScheduledTransactionList transactions={[createTransaction()]} onRefresh={onRefresh} />);

    fireEvent.click(screen.getByTitle('Post Transaction'));
    fireEvent.click(screen.getByText('Post'));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to post transaction');
    });
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it('refreshes the stale list when the server refuses a skip with 409', async () => {
    mockSkip.mockRejectedValueOnce(conflict('changed'));
    const onRefresh = vi.fn();
    render(<ScheduledTransactionList transactions={[createTransaction()]} onRefresh={onRefresh} />);

    fireEvent.click(screen.getByTitle('Skip Occurrence'));
    fireEvent.click(screen.getByText('Skip'));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to skip occurrence');
    });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it('does not refresh when a post fails with an error other than 409', async () => {
    mockPost.mockRejectedValueOnce(new AxiosError('Server', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 500,
      statusText: 'Server Error',
      data: {},
      headers: {},
      config: { headers: new AxiosHeaders() },
    }));
    const onRefresh = vi.fn();
    render(<ScheduledTransactionList transactions={[createTransaction()]} onRefresh={onRefresh} />);

    fireEvent.click(screen.getByTitle('Post Transaction'));
    fireEvent.click(screen.getByText('Post'));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to post transaction');
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  // --- Category with color ---
  it('renders category with custom color style', () => {
    const transactions = [createTransaction({
      category: { name: 'Food', color: '#4CAF50' },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // The chip wears the colour; its text sits in the span that may be cut.
    const categorySpan = screen.getByText('Food').parentElement!;
    expect(categorySpan.style.backgroundColor).toBeTruthy();
  });

  it('keeps the whole category readable where the chip cuts it', () => {
    render(
      <ScheduledTransactionList
        transactions={[createTransaction({ category: { id: 'c1', name: 'Car Insurance', color: null } })]}
        categoryLabelMap={new Map([['c1', 'Transportation: Car Insurance']])}
      />,
    );
    expect(screen.getByTitle('Transportation: Car Insurance')).toBeInTheDocument();
  });

  it('draws each column from the same width in the header and the row', () => {
    // A cell that appears before its header shifts every column after it.
    const { container } = render(<ScheduledTransactionList transactions={[createTransaction()]} />);
    const visibility = (cells: NodeListOf<Element>) =>
      Array.from(cells, (cell) =>
        cell.className.split(/\s+/).filter((c) => c === 'hidden' || c.endsWith(':table-cell')).join(' '),
      );
    const head = visibility(container.querySelectorAll('thead th'));
    expect(head).toEqual(visibility(container.querySelectorAll('tbody tr:first-child > td')));
    expect(head.filter(Boolean)).toHaveLength(5);
  });

  it('lets a long heading wrap, so it cannot widen the column past its values', () => {
    // French "Enregistrement automatique" on one line made a 282px column for
    // a cell holding one word, and pushed the date under the pinned cell.
    const { container } = render(<ScheduledTransactionList transactions={[createTransaction()]} />);
    for (const th of container.querySelectorAll('thead th')) {
      expect(th.className).not.toContain('whitespace-nowrap');
    }
  });

  it('gives an overdue row and its pinned Actions cell one opaque ground', () => {
    // A translucent tint on the pinned cell let the due date under it show
    // through in dark mode, and doubled the red.
    render(<ScheduledTransactionList transactions={[createTransaction({ nextDueDate: pastDate(5) })]} />);
    const row = screen.getByText('Netflix').closest('tr')!;
    const grounds = (el: Element) => el.className.split(/\s+/).filter((c) => /^(dark:)?bg-/.test(c));
    expect(grounds(row)).toEqual(grounds(row.lastElementChild!));
    expect(grounds(row).filter((c) => c.includes('/'))).toEqual([]);
  });

  it('renders category without custom color', () => {
    const transactions = [createTransaction({
      category: { name: 'Misc', color: null },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Misc')).toBeInTheDocument();
  });

  // --- Next due date display ---
  it('renders dash when no next due date', () => {
    const transactions = [createTransaction({ nextDueDate: undefined })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Should show dashes for missing date
    const dashes = screen.getAllByText('\u2014');
    expect(dashes.length).toBeGreaterThan(0);
  });

  // --- Payee from payee object (not payeeName) ---
  it('shows payee from payee object when payeeName is null', () => {
    const transactions = [createTransaction({
      name: 'Monthly Rent',
      payeeName: null,
      payee: { name: 'Landlord Inc' },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Landlord Inc')).toBeInTheDocument();
  });

  it('does not show payee when payee object name matches transaction name', () => {
    const transactions = [createTransaction({
      name: 'Netflix',
      payeeName: null,
      payee: { name: 'Netflix' },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    const elements = screen.getAllByText('Netflix');
    expect(elements.length).toBe(1);
  });

  // --- formatAmount edge cases ---
  it('renders dash for NaN amount', () => {
    const transactions = [createTransaction({ amount: NaN })];
    render(<ScheduledTransactionList transactions={transactions} />);
    const dashes = screen.getAllByText('\u2014');
    expect(dashes.length).toBeGreaterThan(0);
  });

  // --- getDueDateStatus edge cases ---
  it('does not show due date badge when nextDueDate is null', () => {
    const transactions = [createTransaction({ nextDueDate: null })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByText('Overdue')).not.toBeInTheDocument();
    expect(screen.queryByText('Due Today')).not.toBeInTheDocument();
  });

  it('does not show due date badge for invalid date string', () => {
    const transactions = [createTransaction({ nextDueDate: 'not-a-date' })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByText('Overdue')).not.toBeInTheDocument();
  });

  // --- Override date same as nextDueDate (no strikethrough) ---
  it('shows only one date when override date equals next due date', () => {
    const transactions = [createTransaction({
      nextDueDate: '2025-04-01',
      nextOverride: {
        overrideDate: '2025-04-01',
        amount: -15.99,
      },
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    // Date should appear but NOT in strikethrough format (only one date shown)
    const dateElements = screen.getAllByText('2025-04-01');
    // No strikethrough: there should be only one element for that date
    expect(dateElements.length).toBe(1);
  });

  // --- categoryColorMap override ---
  it('uses categoryColorMap color when available', () => {
    const colorMap = new Map<string, string | null>();
    colorMap.set('cat-1', '#00FF00');
    const transactions = [createTransaction({
      category: { id: 'cat-1', name: 'Food', color: '#FF0000' },
    })];
    render(<ScheduledTransactionList transactions={transactions} categoryColorMap={colorMap} />);
    const categoryEl = screen.getByText('Food').parentElement!;
    // Color from map (#00FF00) should be used, not category color (#FF0000)
    expect(categoryEl.style.backgroundColor).toContain('00FF00');
  });

  it('falls back to category color when categoryColorMap has null entry', () => {
    const colorMap = new Map<string, string | null>();
    colorMap.set('cat-1', null);
    const transactions = [createTransaction({
      category: { id: 'cat-1', name: 'Food', color: '#FF0000' },
    })];
    render(<ScheduledTransactionList transactions={transactions} categoryColorMap={colorMap} />);
    const categoryEl = screen.getByText('Food').parentElement!;
    // Falls back to category.color
    expect(categoryEl.style.backgroundColor).toContain('FF0000');
  });

  // --- Long-press context menu ---
  it('opens context menu after long press on a row', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Netflix').closest('tr')!;

    // Simulate long press: mousedown and wait 800ms
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    // Context menu should open with the transaction name
    expect(screen.getAllByText('Netflix').length).toBeGreaterThan(1);
    expect(screen.getByText('Post Transaction')).toBeInTheDocument();
  });

  it('context menu shows Skip Occurrence for recurring transactions', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    expect(screen.getByText('Skip Occurrence')).toBeInTheDocument();
  });

  it('context menu does not show Skip for ONCE frequency', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: true, frequency: 'ONCE' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    expect(screen.queryByText('Skip Occurrence')).not.toBeInTheDocument();
  });

  it('context menu does not show Post/Skip for inactive transactions', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: false, frequency: 'MONTHLY', name: 'Inactive Sub' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Inactive Sub').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    expect(screen.queryByText('Post Transaction')).not.toBeInTheDocument();
    expect(screen.queryByText('Skip Occurrence')).not.toBeInTheDocument();
  });

  it('context menu Post calls onPost when provided', async () => {
    const { act } = await import('@/test/render');
    const onPost = vi.fn();
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} onPost={onPost} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    fireEvent.click(screen.getByText('Post Transaction'));
    expect(onPost).toHaveBeenCalledWith(transaction);
  });

  it('context menu Post opens confirm dialog when no onPost prop', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    fireEvent.click(screen.getByText('Post Transaction'));
    expect(screen.getByText(/Post "Netflix"/)).toBeInTheDocument();
  });

  it('context menu Skip opens confirm dialog', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    // Click the "Skip Occurrence" button inside the context menu (it's inside the Modal)
    const skipButtons = screen.getAllByText('Skip Occurrence');
    fireEvent.click(skipButtons[0]);
    // After clicking, the confirm dialog for "Skip" should appear
    expect(screen.getByText(/Skip this occurrence of "Netflix"/)).toBeInTheDocument();
  });

  it('context menu Delete opens confirm dialog', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    fireEvent.click(screen.getByText('Delete'));
    expect(screen.getByText('Delete Scheduled Transaction')).toBeInTheDocument();
  });

  it('context menu Edit Schedule calls onEdit', async () => {
    const { act } = await import('@/test/render');
    const onEdit = vi.fn();
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} onEdit={onEdit} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    fireEvent.click(screen.getByText('Edit Schedule'));
    expect(onEdit).toHaveBeenCalledWith(transaction);
  });

  it('context menu Edit Occurrence calls onEditOccurrence', async () => {
    const { act } = await import('@/test/render');
    const onEditOccurrence = vi.fn();
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} onEditOccurrence={onEditOccurrence} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    fireEvent.click(screen.getByText('Edit Occurrence'));
    expect(onEditOccurrence).toHaveBeenCalledWith(transaction);
  });

  it('does not open context menu when touch moves beyond threshold before long press fires', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Netflix').closest('tr')!;

    // Start a touch (records touch position)
    fireEvent.touchStart(row, {
      touches: [{ clientX: 0, clientY: 0 }],
    });

    // Move beyond the 10px threshold to cancel the long press timer
    fireEvent.touchMove(row, {
      touches: [{ clientX: 50, clientY: 50 }],
    });

    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    // Context menu should NOT appear since touch moved beyond threshold
    expect(screen.queryByText('Post Transaction')).not.toBeInTheDocument();
  });

  it('mouseUp cancels long press before context menu opens', async () => {
    const { act } = await import('@/test/render');
    const transaction = createTransaction({ isActive: true, frequency: 'MONTHLY' });
    render(<ScheduledTransactionList transactions={[transaction]} />);

    const row = screen.getByText('Netflix').closest('tr')!;
    fireEvent.mouseDown(row);
    fireEvent.mouseUp(row); // cancel before 750ms

    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    expect(screen.queryByText('Post Transaction')).not.toBeInTheDocument();
  });

  it('row click is ignored immediately after long press was triggered', async () => {
    const { act } = await import('@/test/render');
    const onEdit = vi.fn();
    const transaction = createTransaction({ isActive: true });
    render(<ScheduledTransactionList transactions={[transaction]} onEdit={onEdit} />);

    const row = screen.getAllByText('Netflix')[0].closest('tr')!;
    fireEvent.mouseDown(row);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });

    // While context menu is open, clicking the row would trigger onClick which
    // checks longPressTriggered -- it should be true so onEdit is not called
    fireEvent.click(row);
    expect(onEdit).not.toHaveBeenCalled();
  });

  // --- occurrencesRemaining: null (no badge) ---
  it('does not show occurrences remaining when null', () => {
    const transactions = [createTransaction({ occurrencesRemaining: null })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.queryByText(/left/)).not.toBeInTheDocument();
  });

  // --- Split badge with no splits array ---
  it('displays Split (0) when splits array is empty', () => {
    const transactions = [createTransaction({
      isSplit: true,
      splits: [],
    })];
    render(<ScheduledTransactionList transactions={transactions} />);
    expect(screen.getByText('Split (0)')).toBeInTheDocument();
  });

  // --- overrideCount singular vs plural ---
  it('shows singular modified text for overrideCount of 1', () => {
    const transactions = [createTransaction({ overrideCount: 1 })];
    render(<ScheduledTransactionList transactions={transactions} />);
    const badge = screen.getByText('1 modified');
    expect(badge).not.toHaveAttribute('title');
    expect(screen.getByRole('button', { name: '1 upcoming occurrence modified' })).toBeInTheDocument();
  });

  it('shows plural modified text for overrideCount > 1', () => {
    const transactions = [createTransaction({ overrideCount: 2 })];
    render(<ScheduledTransactionList transactions={transactions} />);
    const badge = screen.getByText('2 modified');
    expect(badge).not.toHaveAttribute('title');
    expect(screen.getByRole('button', { name: '2 upcoming occurrences modified' })).toBeInTheDocument();
  });
});

describe('ScheduledTransactionList - foreign currency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the biller amount in its own currency under the converted estimate', () => {
    const transactions = [
      createTransaction({
        amount: -54.61,
        currencyCode: 'CAD',
        originalAmount: -40,
        originalCurrencyCode: 'USD',
        exchangeRate: 1.365234,
      }),
    ];
    render(<ScheduledTransactionList transactions={transactions} />);

    expect(screen.getByText('-$54.61')).toBeInTheDocument();
    expect(screen.getByText('USD 40.00')).toBeInTheDocument();
    // What the second figure is: an InfoTooltip beside it, not a hover-only
    // `title` a phone never shows.
    expect(screen.getByText('USD 40.00').closest('[title]')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'The amount the biller charges, in its own currency' }),
    ).toBeInTheDocument();
  });

  // Issue #2458: an estimated foreign bill's second line is its month's
  // biller-currency estimate, never the stored snapshot.
  it("shows an estimated foreign bill's biller-currency estimate, not the snapshot", () => {
    const estimated = (months: Record<string, unknown>) =>
      createTransaction({
        amount: -140,
        currencyCode: 'CAD',
        originalAmount: -100,
        originalCurrencyCode: 'USD',
        exchangeRate: 1.4,
        nextDueDate: '2026-12-15',
        amountIsEstimated: true,
        effectiveAmount: -154,
        amountEstimate: {
          status: Object.keys(months).length > 0 ? 'estimated' : 'no-history',
          currencyCode: 'CAD',
          originalCurrencyCode: 'USD',
          exchangeRate: 1.4,
          months,
          paymentCount: 3,
          latestPaymentDate: '2026-11-01',
          growthRate: null,
          historyMonths: 24,
          missingPair: null,
        },
      } as never);
    const { unmount } = render(
      <ScheduledTransactionList
        transactions={[
          estimated({ '2026-12': { amount: -154, basis: 'recent', originalAmount: -110 } }),
        ]}
      />,
    );
    expect(screen.getByText('USD 110.00')).toBeInTheDocument();
    expect(screen.queryByText('USD 100.00')).not.toBeInTheDocument();
    unmount();

    render(<ScheduledTransactionList transactions={[estimated({})]} />);
    expect(screen.queryByText(/USD \d/)).not.toBeInTheDocument();
  });

  it('shows no second line for an ordinary schedule', () => {
    render(<ScheduledTransactionList transactions={[createTransaction()]} />);
    expect(screen.queryByText(/USD/)).not.toBeInTheDocument();
  });
});

/**
 * Issue #1203: the list had no density control at all, so every bill occupied
 * roughly three lines and nothing could be done about it. The control itself
 * lives on the Bills page, beside the List/Calendar and All/Bills/Deposits
 * selectors (its tests are there); what belongs here is that the level the
 * store holds for `bills` is what reaches the DOM.
 */
describe('ScheduledTransactionList - row density', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useDensityStore.setState({ densities: {} });
  });

  it.each([
    ['normal', 'px-3 sm:px-6 py-4'],
    ['compact', 'px-4 py-2'],
    ['dense', 'px-3 py-1'],
  ] as const)('uses the default scale at %s density', (level, expected) => {
    useDensityStore.setState({ densities: { bills: level } });
    render(<ScheduledTransactionList transactions={[createTransaction()]} />);

    const cell = screen.getByText('Netflix').closest('td');
    for (const cls of expected.split(' ')) {
      expect(cell?.className, `${level}: ${cls}`).toContain(cls);
    }
  });

  it('puts the payee beside the name at dense instead of under it', () => {
    useDensityStore.setState({ densities: { bills: 'dense' } });
    render(
      <ScheduledTransactionList
        transactions={[createTransaction({ payeeName: 'Netflix Inc' })]}
      />,
    );

    // Same parent, laid out as a row: the three-line row the issue reported is
    // one line at dense, and the payee is still on screen rather than dropped.
    const name = screen.getByText('Netflix');
    const payee = screen.getByText('Netflix Inc');
    expect(payee.parentElement).toBe(name.parentElement);
    expect(name.parentElement?.className).toContain('flex');
  });

  it('stacks the payee under the name at normal', () => {
    render(
      <ScheduledTransactionList
        transactions={[createTransaction({ payeeName: 'Netflix Inc' })]}
      />,
    );

    expect(screen.getByText('Netflix').parentElement?.className).not.toContain('flex');
  });

  it('stripes alternating rows once the padding between them is gone', () => {
    useDensityStore.setState({ densities: { bills: 'compact' } });
    render(
      <ScheduledTransactionList
        transactions={[
          createTransaction({ id: 's1', name: 'First' }),
          createTransaction({ id: 's2', name: 'Second' }),
        ]}
      />,
    );

    expect(screen.getByText('First').closest('tr')?.className).toContain('bg-white');
    expect(screen.getByText('Second').closest('tr')?.className).toContain('bg-gray-50');
  });

  it('leaves an overdue row its own ground rather than striping it', () => {
    useDensityStore.setState({ densities: { bills: 'compact' } });
    render(
      <ScheduledTransactionList
        transactions={[
          createTransaction({ id: 's1', name: 'First' }),
          createTransaction({ id: 's2', name: 'Second', nextDueDate: pastDate(3) }),
        ]}
      />,
    );

    const overdue = screen.getByText('Second').closest('tr')!;
    expect(overdue.className).toContain('bg-red-50');
    expect(overdue.className).not.toContain('bg-gray-50');
  });
});
