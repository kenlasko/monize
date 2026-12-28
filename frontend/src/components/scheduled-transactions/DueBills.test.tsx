import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@/test/render';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { DUE_BILLS_SHOWN, DueBills } from './DueBills';

const TODAY = '2026-11-23';

vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => TODAY }));
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ dateFormat: 'browser', datePattern: 'YYYY-MM-DD', formatDate: (d: string) => d }),
}));

const makeScheduled = (overrides: Partial<ScheduledTransaction> = {}) =>
  ({
    id: 'st-1',
    name: 'Rent',
    amount: -1500,
    currencyCode: 'CAD',
    frequency: 'MONTHLY',
    nextDueDate: '2026-11-25',
    isActive: true,
    autoPost: false,
    isTransfer: false,
    isSplit: false,
    isInvestment: false,
    nextOverride: null,
    accountId: 'chequing',
    account: { id: 'chequing', name: 'Chequing' },
    payeeName: 'Oak Property',
    ...overrides,
  }) as unknown as ScheduledTransaction;

const accounts = [
  { id: 'chequing', name: 'Chequing' },
  { id: 'brokerage', name: 'Brokerage', linkedAccountId: 'brokerage-cash' },
  { id: 'brokerage-cash', name: 'Brokerage Cash' },
] as unknown as Account[];

function renderDue(scheduledTransactions: ScheduledTransaction[], onPost = vi.fn()) {
  render(
    <DueBills scheduledTransactions={scheduledTransactions} accounts={accounts} today={TODAY} onPost={onPost} />,
  );
  return onPost;
}

const rows = () => screen.getAllByRole('listitem');

describe('DueBills', () => {
  it('lists what is overdue, due today or due within the week, soonest first', () => {
    renderDue([
      makeScheduled({ id: 'week', name: 'Phone', nextDueDate: '2026-11-29' }),
      makeScheduled({ id: 'later', name: 'Insurance', nextDueDate: '2026-11-30' }),
      makeScheduled({ id: 'today', name: 'Water', nextDueDate: TODAY }),
      makeScheduled({ id: 'late', name: 'Property tax', nextDueDate: '2026-11-14' }),
      makeScheduled({ id: 'off', name: 'Old gym', nextDueDate: '2026-11-20', isActive: false }),
      makeScheduled({ id: 'undated', name: 'No date', nextDueDate: null as unknown as string }),
    ]);
    expect(rows().map((row) => within(row).getByRole('button').getAttribute('aria-label'))).toEqual([
      'Post Property tax',
      'Post Water',
      'Post Phone',
    ]);
    expect(within(rows()[0]).getByText('Overdue')).toBeInTheDocument();
    expect(within(rows()[1]).getByText('Due Today')).toBeInTheDocument();
    expect(within(rows()[2]).getByText('Due Soon')).toBeInTheDocument();
  });

  it('shows the occurrence that will post: its moved date and its own amount', () => {
    renderDue([
      makeScheduled({
        nextDueDate: '2026-12-10',
        nextOverride: { id: 'o1', originalDate: '2026-12-10', overrideDate: '2026-11-24', amount: -1600 } as never,
      }),
      makeScheduled({
        id: 'moved-out',
        name: 'Moved out',
        nextDueDate: '2026-11-24',
        nextOverride: { id: 'o2', originalDate: '2026-11-24', overrideDate: '2026-12-20', amount: null } as never,
      }),
    ]);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('2026-11-24');
    expect(rows()[0]).toHaveTextContent('1,600.00');
    expect(rows()[0]).not.toHaveTextContent('1,500.00');
  });

  it('says an amount is unknown rather than drawing a zero or the stored one', () => {
    renderDue([makeScheduled({ effectiveAmount: null, effectiveAmountCurrencyCode: 'CAD' } as never)]);
    expect(rows()[0]).not.toHaveTextContent('1,500');
    expect(rows()[0]).not.toHaveTextContent('0.00');
  });

  it('names the payee and the account the cash settles in', () => {
    renderDue([
      makeScheduled(),
      makeScheduled({ id: 'fund', name: 'Index fund', payeeName: null, isInvestment: true, accountId: 'brokerage' }),
    ]);
    expect(within(rows()[0]).getByText('Oak Property \u00b7 Chequing')).toBeInTheDocument();
    expect(within(rows()[1]).getByText('Brokerage Cash')).toBeInTheDocument();
  });

  it('marks the ones that post themselves, after the ones left to do on the same day', () => {
    renderDue([makeScheduled({ autoPost: true }), makeScheduled({ id: 'hand', name: 'Water' })]);
    expect(within(rows()[0]).getByText('Water')).toBeInTheDocument();
    expect(within(rows()[0]).queryByText('Posts automatically')).not.toBeInTheDocument();
    expect(within(rows()[1]).getByText('Posts automatically')).toBeInTheDocument();
  });

  it('posts the bill of the row', () => {
    const water = makeScheduled({ id: 'water', name: 'Water' });
    const onPost = renderDue([makeScheduled(), water]);
    fireEvent.click(screen.getByRole('button', { name: 'Post Water' }));
    expect(onPost).toHaveBeenCalledExactlyOnceWith(water);
  });

  it('keeps a long list short until asked for the rest', () => {
    renderDue(
      Array.from({ length: DUE_BILLS_SHOWN + 2 }, (_, i) => makeScheduled({ id: `s${i}`, name: `Bill ${i}` })),
    );
    expect(rows()).toHaveLength(DUE_BILLS_SHOWN);
    const more = screen.getByRole('button', { name: 'Show 2 more' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(rows()).toHaveLength(DUE_BILLS_SHOWN + 2);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(rows()).toHaveLength(DUE_BILLS_SHOWN);
  });

  it('draws nothing when nothing is due', () => {
    renderDue([makeScheduled({ nextDueDate: '2027-01-15' })]);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.queryByText('Overdue and Due Soon')).not.toBeInTheDocument();
  });
});
