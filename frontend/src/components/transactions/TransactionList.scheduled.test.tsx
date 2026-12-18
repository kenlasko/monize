import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@/test/render';
import { TransactionList } from './TransactionList';
import { Transaction, TransactionStatus } from '@/types/transaction';
import type { Account } from '@/types/account';
import type { AppliedForecastOccurrence } from '@/types/banking-detail';
import { toScheduledRegisterRow } from '@/lib/scheduled-register-rows';
import { clearCurrencyDecimals, registerCurrencyDecimals } from '@/lib/currency-decimals';

/**
 * Scheduled occurrences drawn in the register as projected rows (issue
 * #3131): marked as coming from Bills & Deposits in every layout, carrying
 * the projected running balance, never selectable, and opened through their
 * own handler rather than the transaction editor.
 */

const style = vi.hoisted(() => ({ value: 'standard' as 'standard' | 'folio' | 'pebble' }));
vi.mock('@/hooks/useUiStyle', () => ({ useUiStyle: () => style.value }));
vi.mock('@/hooks/useIsMobile', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useIsMobile')>()),
  useIsMobile: () => false,
  useIsLgUp: () => true,
}));
vi.mock('@/lib/transactions', () => ({
  transactionsApi: { delete: vi.fn(), deleteTransfer: vi.fn(), updateStatus: vi.fn() },
}));
vi.mock('@/lib/attachments', async (orig) => ({
  ...(await orig<typeof import('@/lib/attachments')>()),
  attachmentsApi: { list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/lib/warranties', async (orig) => ({
  ...(await orig<typeof import('@/lib/warranties')>()),
  warrantiesApi: { list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    dateFormat: 'browser',
    datePattern: 'YYYY-MM-DD',
    formatDate: (d: string) => d,
    formatDateWithoutYear: (d: Date | string) => String(d).slice(5),
  }),
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      // A coin's figures print whole, so its eight places can be read.
      formatCurrency: (n: number, code?: string) => (code === 'BTC' ? `${n} BTC` : `$${n.toFixed(2)}`),
    }),
  };
});
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2026-12-18' }));

const account = {
  id: 'acc-1',
  userId: 'u',
  name: 'Chequing',
  accountType: 'CHEQUING',
  currencyCode: 'CAD',
} as unknown as Account;

function posted(id: string, date: string, amount: number): Transaction {
  return {
    id,
    userId: 'u',
    accountId: 'acc-1',
    account,
    transactionDate: date,
    payeeId: null,
    payeeName: `Posted ${id}`,
    payee: null,
    categoryId: null,
    category: null,
    amount,
    currencyCode: 'CAD',
    exchangeRate: 1,
    originalAmount: null,
    originalCurrencyCode: null,
    description: null,
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isCleared: false,
    isReconciled: false,
    isVoid: false,
    reconciledDate: null,
    isSplit: false,
    parentTransactionId: null,
    isTransfer: false,
    linkedTransactionId: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

const rent: AppliedForecastOccurrence = {
  scheduledTransactionId: 'st-1',
  name: 'Rent',
  originalDate: '2026-12-20',
  occurrenceDate: '2026-12-20',
  appliedOn: '2026-12-20',
  overdue: false,
  amount: -200,
  categoryId: null,
  description: null,
  isSplit: false,
};
const phone: AppliedForecastOccurrence = {
  scheduledTransactionId: 'st-2',
  name: 'Phone bill',
  originalDate: '2026-12-01',
  occurrenceDate: '2026-12-01',
  appliedOn: '2026-12-19',
  overdue: true,
  amount: -50,
  categoryId: null,
  description: null,
  isSplit: false,
};

// Newest first: a posted future row, today's row, an older one. The ledger
// after the newest row is 920.
const page = [
  posted('future', '2026-12-22', -50),
  posted('today', '2026-12-18', -10),
  posted('past', '2026-11-30', -20),
];
const rows = [phone, rent].map((o) => toScheduledRegisterRow(o, null, account, new Map()));

function renderList(overrides: Partial<React.ComponentProps<typeof TransactionList>> = {}) {
  return render(
    <TransactionList
      transactions={page}
      scheduledRows={rows}
      scheduledOccurrences={[rent, phone]}
      isSingleAccountView
      startingBalance={920}
      sort={{ field: 'date', direction: 'desc' }}
      rowsSort={{ field: 'date', direction: 'desc' }}
      onEdit={vi.fn()}
      {...overrides}
    />,
  );
}

describe('TransactionList scheduled rows (issue #3131)', () => {
  beforeEach(() => {
    style.value = 'standard';
  });

  it('draws each occurrence among the posted rows by date, marked as scheduled', async () => {
    await act(async () => {
      renderList();
    });
    const drawn = Array.from(document.querySelectorAll('tbody tr.ui-register-row')).map(
      (tr) => tr.textContent ?? '',
    );
    expect(drawn.map((text) => text.match(/Posted \w+|Rent|Phone bill/)?.[0])).toEqual([
      'Posted future',
      'Rent',
      'Posted today',
      'Phone bill',
      'Posted past',
    ]);
    expect(document.querySelectorAll('tr[data-scheduled="true"]')).toHaveLength(2);
    expect(screen.getAllByTestId('scheduled-row-badge')).toHaveLength(2);
    // Only the overdue one says so.
    expect(screen.getAllByText('Overdue')).toHaveLength(1);
  });

  it('carries the projected balance on the occurrence and every row after it', async () => {
    await act(async () => {
      renderList();
    });
    const balanceOf = (name: string) =>
      Array.from(document.querySelectorAll('tbody tr.ui-register-row'))
        .find((tr) => tr.textContent?.includes(name))
        ?.textContent ?? '';
    // The ledger walk from 920 after `future`: today 970, past 980. Both are
    // facts and keep their ledger balance.
    expect(balanceOf('Posted past')).toContain('$980.00');
    expect(balanceOf('Posted today')).toContain('$970.00');
    // The overdue bill lands tomorrow (-50) and rent on 12-20 (-200).
    expect(balanceOf('Rent')).toContain('$720.00');
    expect(balanceOf('Posted future')).toContain('$670.00');
  });

  it("gives a page with nothing posted on it the forecast's balances, which has no seed", async () => {
    // A range that starts tomorrow: no posted rows, so the server sends no
    // starting balance. The forecast reached 950 by 12-19 (the overdue bill)
    // and 750 after rent.
    await act(async () => {
      renderList({
        transactions: [],
        scheduledRows: [toScheduledRegisterRow(rent, null, account, new Map())],
        startingBalance: undefined,
        scheduledForecastPoints: [
          { date: '2026-12-18', balance: 1000 },
          { date: '2026-12-19', balance: 950 },
          { date: '2026-12-20', balance: 750 },
        ],
      });
    });
    const rentRow = Array.from(document.querySelectorAll('tbody tr.ui-register-row')).find((tr) =>
      tr.textContent?.includes('Rent'),
    );
    expect(rentRow?.textContent).toContain('$750.00');
  });

  it("projects a coin account's empty page at the coin's eight places", async () => {
    registerCurrencyDecimals([{ code: 'BTC', decimalPlaces: 8 }]);
    try {
      const wallet = { ...account, currencyCode: 'BTC' } as Account;
      const coinRent = { ...rent, amount: -0.00012345 };
      await act(async () => {
        renderList({
          transactions: [],
          scheduledRows: [toScheduledRegisterRow(coinRent, null, wallet, new Map())],
          scheduledOccurrences: [coinRent],
          startingBalance: undefined,
          scheduledForecastPoints: [
            { date: '2026-12-18', balance: 1.23456789 },
            { date: '2026-12-20', balance: 1.23444444 },
          ],
        });
      });
      const rentRow = Array.from(document.querySelectorAll('tbody tr.ui-register-row')).find((tr) =>
        tr.textContent?.includes('Rent'),
      );
      // 1.23456789 - 0.00012345; at a fiat's four places it would read 1.2345.
      expect(rentRow?.textContent).toContain('1.23444444 BTC');
    } finally {
      act(() => clearCurrencyDecimals());
    }
  });

  it('opens an occurrence through its own handler, never the editor', async () => {
    const onEdit = vi.fn();
    const onScheduledRowClick = vi.fn();
    await act(async () => {
      renderList({ onEdit, onScheduledRowClick });
    });
    fireEvent.click(screen.getByText('Rent'));
    expect(onScheduledRowClick).toHaveBeenCalledWith(expect.objectContaining({ id: 'scheduled:st-1:2026-12-20' }));
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('offers no checkbox on a scheduled row in selection mode', async () => {
    await act(async () => {
      renderList({ selectionMode: true, selectedIds: new Set(), onToggleSelection: vi.fn() });
    });
    expect(screen.getAllByRole('checkbox')).toHaveLength(
      // The header's select-all and the three posted rows.
      1 + page.length,
    );
  });

  it('marks the rows in the Pebble register and keeps them out of the inspector', async () => {
    style.value = 'pebble';
    const onScheduledRowClick = vi.fn();
    await act(async () => {
      renderList({ onScheduledRowClick });
    });
    const scheduled = document.querySelectorAll('[data-testid="pebble-row"][data-scheduled="true"]');
    expect(scheduled).toHaveLength(2);
    // The inspector opens on the first posted row, not the scheduled one above it.
    expect(scheduled[0].getAttribute('aria-current')).toBeNull();
    fireEvent.click(scheduled[0]);
    expect(onScheduledRowClick).toHaveBeenCalledTimes(1);
  });

  it('nets a projected row on its own day, but not an overdue one, which moves the balance tomorrow', async () => {
    style.value = 'pebble';
    await act(async () => {
      renderList();
    });
    const headingOf = (name: string) =>
      screen.getAllByText(name)[0].closest('section')?.querySelector('div')?.textContent ?? '';
    expect(headingOf('Rent')).toContain('200.00');
    expect(headingOf('Phone bill')).not.toContain('50.00');
  });

  it('marks the rows in the Folio register', async () => {
    style.value = 'folio';
    await act(async () => {
      renderList();
    });
    expect(document.querySelectorAll('tr[data-scheduled="true"]')).toHaveLength(2);
  });
});
