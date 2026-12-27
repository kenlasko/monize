import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import { UpcomingBills } from './UpcomingBills';

/**
 * What the default "Due soon" list says about money that will not be there. It
 * used to answer "nothing within the reminder windows" while a mortgage five
 * days away overdrew its account.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

// Never answers unless a test says so: the rows then arrive outside `act`.
const { loadFuture } = vi.hoisted(() => ({ loadFuture: vi.fn() }));
vi.mock('@/lib/future-transactions', () => ({ loadFutureTransactions: loadFuture }));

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
const renderWidget = (transactions: object[], account: object = chequing, maxItems = 20) =>
  render(
    <UpcomingBills
      accounts={[account] as never}
      scheduledTransactions={transactions as never}
      isLoading={false}
      maxItems={maxItems}
    />,
  );

describe('UpcomingBills: a bill that overdraws its account', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 27, 12));
    widgetConfig.current = { scope: 'dueSoon', view: 'list' };
    uiStyle.current = 'standard';
    loadFuture.mockReset().mockReturnValue(new Promise(() => {}));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(['standard', 'folio', 'pebble', 'money'])(
    'is listed before its reminder window, naming the account, the balance and the day (%s)',
    (style) => {
      uiStyle.current = style;
      renderWidget([bill('Mortgage', -2100, '2027-01-01')]);
      expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
      // Read out as part of the row, not as a picture beside it.
      expect(
        screen.getByRole('button', { name: /Mortgage.*Would take Primary Chequing to -\$2,099\.10 on Jan 1/ }),
      ).toBeInTheDocument();
    },
  );

  it('leaves a bill its account covers to its reminder window', () => {
    renderWidget([bill('Mortgage', -2100, '2027-01-01')], { ...chequing, currentBalance: 2100 });
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });

  it('leaves one more than a month away to its reminder window, and marks it under All upcoming', () => {
    const insurance = bill('Insurance', -900, '2027-09-01');
    const { unmount } = renderWidget([insurance]);
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
    unmount();
    widgetConfig.current = { scope: 'all', view: 'list' };
    renderWidget([insurance]);
    expect(screen.getByText('Would take Primary Chequing to -$899.10 on Sep 1')).toBeInTheDocument();
  });

  it('names no day for one that is overdue: its money moves when it is posted', () => {
    renderWidget([bill('Hydro', -50, '2026-12-20')]);
    expect(screen.getByText('Would take Primary Chequing to -$49.10 when posted')).toBeInTheDocument();
  });

  it('is not the one cut off behind "+N more"', () => {
    const covered = { accountId: 'other', settlementAccountId: 'other' };
    const soon = [1, 2, 3].map((n) => bill(`Small ${n}`, -1, `2026-12-${27 + n}`, covered));
    renderWidget([...soon, bill('Mortgage', -2100, '2027-01-01')], chequing, 2);
    expect(screen.getAllByRole('button', { name: /Small|Mortgage/ }).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Small 1'),
      expect.stringContaining('Mortgage'),
    ]);
    expect(screen.getByRole('button', { name: '+2 more' })).toBeInTheDocument();
  });

  it('gives a place to the first bill that overdraws an account, and the rest to the soonest', () => {
    const overdue = bill('Card payment', -5, '2026-12-20', { accountId: 'other', settlementAccountId: 'other' });
    const bills = ['2027-01-05', '2027-01-12', '2027-01-20'].map((date, n) => bill(`Bill ${n + 1}`, -50, date));
    renderWidget([overdue, ...bills], chequing, 2);
    expect(screen.getAllByRole('button', { name: /Bill|Card/ }).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Card payment'),
      expect.stringContaining('Bill 1'),
    ]);
  });

  it('shows a date, not a weekday, for one past the coming week in the Pebble style', () => {
    uiStyle.current = 'pebble';
    renderWidget([bill('Gym', -50, '2027-01-02'), bill('Mortgage', -2100, '2027-01-22')]);
    expect(screen.getByRole('button', { name: /^Gym · Saturday/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Mortgage · Jan 22/ })).toBeInTheDocument();
  });

  describe('when transactions are already entered for later days', () => {
    const mortgage = bill('Mortgage', -2100, '2027-01-01');
    const account = { ...chequing, currentBalance: 1000, futureTransactionsSum: -500 };
    const settle = (rows: Promise<object[]>) => {
      loadFuture.mockReturnValue(rows);
      return act(async () => {
        renderWidget([mortgage], account);
      });
    };

    it('counts each on its own day', async () => {
      await settle(Promise.resolve([{ id: 't', accountId: 'chq', name: '', amount: -500, date: '2027-03-15' }]));
      expect(screen.getByText('Would take Primary Chequing to -$1,100.00 on Jan 1')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('waits for them before it says anything', () => {
      renderWidget([mortgage], account);
      expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
      expect(screen.queryByText(/Mortgage/)).not.toBeInTheDocument();
    });

    it('names the account it could not check when they fail to load', async () => {
      await settle(Promise.reject(new Error('offline')));
      expect(screen.getByText(EMPTY)).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Couldn't load all the transactions already dated after today, so a bill that would overdraw Primary Chequing may not be marked/,
      );
    });
  });

  it('is on the calendar of the same scope too', () => {
    widgetConfig.current = { scope: 'dueSoon', view: 'calendar' };
    renderWidget([bill('Mortgage', -2100, '2027-01-01')]);
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getAllByRole('button', { name: 'Mortgage' }).length).toBeGreaterThan(0);
  });
});
