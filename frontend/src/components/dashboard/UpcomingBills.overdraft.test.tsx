import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import { UpcomingBills } from './UpcomingBills';

/**
 * What the default "Due soon" list says about money that will not be there. It
 * used to answer "nothing within the reminder windows" while a mortgage five
 * days away overdrew its account.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const { loadFuture } = vi.hoisted(() => ({ loadFuture: vi.fn() }));
vi.mock('@/lib/future-transactions', () => ({ loadEveryFutureTransaction: loadFuture }));

const { widgetConfig } = vi.hoisted(() => ({
  widgetConfig: { current: { scope: 'dueSoon', view: 'list' } },
}));
vi.mock('@/hooks/useWidgetConfig', () => ({
  useWidgetConfig: () => ({ config: widgetConfig.current, updateConfig: vi.fn() }),
}));
const uiStyle = vi.hoisted(() => ({ current: 'standard' }));
vi.mock('@/hooks/useUiStyle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useUiStyle')>()),
  useUiStyle: () => uiStyle.current,
}));

const chequing = {
  id: 'chq',
  name: 'Primary Chequing',
  accountType: 'CHEQUING',
  currencyCode: 'USD',
  currentBalance: 0.9,
  futureTransactionsSum: 0,
};

const bill = (id: string, amount: number, nextDueDate: string, over: object = {}) => ({
  id,
  name: id,
  accountId: 'chq',
  settlementAccountId: 'chq',
  amount,
  currencyCode: 'USD',
  effectiveAmount: amount,
  effectiveCurrencyCode: 'USD',
  nextDueDate,
  reminderDaysBefore: 3,
  isActive: true,
  autoPost: true,
  ...over,
});

const EMPTY = /No overdue or upcoming bills/;
const widget = (transactions: object[], accounts: object[], maxItems = 20) => (
  <UpcomingBills
    accounts={accounts as never}
    scheduledTransactions={transactions as never}
    isLoading={false}
    maxItems={maxItems}
  />
);
const renderWidget = async (transactions: object[], account: object = chequing, maxItems = 20) => {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(widget(transactions, [account], maxItems));
  });
  return view;
};

describe('UpcomingBills: a bill that overdraws its account', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 27, 12));
    widgetConfig.current = { scope: 'dueSoon', view: 'list' };
    uiStyle.current = 'standard';
    loadFuture.mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(['standard', 'folio', 'pebble', 'money'])(
    'is listed before its reminder window, naming the account, the balance and the day (%s)',
    async (style) => {
      uiStyle.current = style;
      await renderWidget([bill('Mortgage', -2100, '2027-01-01')]);
      expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
      // Read out as part of the row, not as a picture beside it.
      expect(
        screen.getByRole('button', { name: /Mortgage.*Would take Primary Chequing to -\$2,099\.10 on Jan 1/ }),
      ).toBeInTheDocument();
    },
  );

  it('leaves a bill its account covers to its reminder window', async () => {
    await renderWidget([bill('Mortgage', -2100, '2027-01-01')], { ...chequing, currentBalance: 2100 });
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });

  it('leaves one more than a month away to its reminder window, and marks it under All upcoming', async () => {
    const insurance = bill('Insurance', -900, '2027-09-01');
    const { unmount } = await renderWidget([insurance]);
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
    unmount();
    widgetConfig.current = { scope: 'all', view: 'list' };
    await renderWidget([insurance]);
    expect(screen.getByText('Would take Primary Chequing to -$899.10 on Sep 1')).toBeInTheDocument();
  });

  it('names no day for one that is overdue: its money moves when it is posted', async () => {
    await renderWidget([bill('Hydro', -50, '2026-12-20')]);
    expect(screen.getByText('Would take Primary Chequing to -$49.10 when posted')).toBeInTheDocument();
  });

  it('is not the one cut off behind "+N more"', async () => {
    const covered = { accountId: 'other', settlementAccountId: 'other' };
    const soon = [1, 2, 3].map((n) => bill(`Small ${n}`, -1, `2026-12-${27 + n}`, covered));
    await renderWidget([...soon, bill('Mortgage', -2100, '2027-01-01')], chequing, 2);
    expect(screen.getAllByRole('button', { name: /Small|Mortgage/ }).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Small 1'),
      expect.stringContaining('Mortgage'),
    ]);
    expect(screen.getByRole('button', { name: '+2 more' })).toBeInTheDocument();
  });

  it('gives a place to the first bill that overdraws an account, and the rest to the soonest', async () => {
    const overdue = bill('Card payment', -5, '2026-12-20', { accountId: 'other', settlementAccountId: 'other' });
    const bills = ['2027-01-05', '2027-01-12', '2027-01-20'].map((date, n) => bill(`Bill ${n + 1}`, -50, date));
    await renderWidget([overdue, ...bills], chequing, 2);
    expect(screen.getAllByRole('button', { name: /Bill|Card/ }).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Card payment'),
      expect.stringContaining('Bill 1'),
    ]);
  });

  it('shows a date, not a weekday, for one past the coming week in the Pebble style', async () => {
    uiStyle.current = 'pebble';
    await renderWidget([bill('Gym', -50, '2027-01-02'), bill('Mortgage', -2100, '2027-01-22')]);
    expect(screen.getByRole('button', { name: /^Gym · Saturday/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Mortgage · Jan 22/ })).toBeInTheDocument();
  });

  it('gives the year of one so far off that the day alone reads as the coming one', async () => {
    widgetConfig.current = { scope: 'all', view: 'list' };
    await renderWidget([bill('Tax', -50, '2028-01-05')]);
    expect(screen.getByText('Would take Primary Chequing to -$49.10 on Jan 5, 2028')).toBeInTheDocument();
  });

  describe('when transactions are already entered for later days', () => {
    const mortgage = bill('Mortgage', -2100, '2027-01-01');
    const account = { ...chequing, currentBalance: 1000 };
    const entered = (amount: number, date: string) => ({ id: date, accountId: 'chq', name: '', amount, date });

    it('counts each on its own day', async () => {
      loadFuture.mockResolvedValue([entered(-500, '2027-03-15')]);
      await renderWidget([mortgage], account);
      expect(screen.getByText('Would take Primary Chequing to -$1,100.00 on Jan 1')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('waits for them before it says that nothing is upcoming', async () => {
      loadFuture.mockReturnValue(new Promise(() => {}));
      await renderWidget([mortgage], account);
      expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
      expect(screen.queryByText(/Mortgage/)).not.toBeInTheDocument();
    });

    it('does not keep a bill already due from the reader while they load', async () => {
      loadFuture.mockReturnValue(new Promise(() => {}));
      await renderWidget([bill('Hydro', -50, '2026-12-26'), mortgage], account);
      expect(screen.getByText('Hydro')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('names the account it could not check when they fail to load, although nothing else says there are any', async () => {
      loadFuture.mockRejectedValue(new Error('offline'));
      await renderWidget([mortgage], { ...account, futureTransactionsSum: 0 });
      expect(screen.getByText(EMPTY)).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Couldn't load all the transactions already dated after today, so a bill that would overdraw Primary Chequing may not be marked/,
      );
    });

    it('loads them again with new balances, as a dashboard left open past midnight does', async () => {
      loadFuture.mockResolvedValue([entered(-500, '2026-12-28')]);
      const { rerender } = await renderWidget([mortgage], account);
      expect(screen.getByText('Would take Primary Chequing to -$1,600.00 on Jan 1')).toBeInTheDocument();
      vi.setSystemTime(new Date(2026, 11, 28, 0, 5));
      loadFuture.mockResolvedValue([]);
      await act(async () => {
        rerender(widget([mortgage], [{ ...account, currentBalance: 500 }]));
      });
      expect(loadFuture).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Would take Primary Chequing to -$1,600.00 on Jan 1')).toBeInTheDocument();
    });
  });

  it('is on the calendar of the same scope too', async () => {
    widgetConfig.current = { scope: 'dueSoon', view: 'calendar' };
    await renderWidget([bill('Mortgage', -2100, '2027-01-01')]);
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getAllByRole('button', { name: 'Mortgage' }).length).toBeGreaterThan(0);
  });
});
