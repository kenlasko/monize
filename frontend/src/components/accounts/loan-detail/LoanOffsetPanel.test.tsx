import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@/test/render';
import { LoanOffsetPanel } from './LoanOffsetPanel';
import type { Account } from '@/types/account';

const mockGetAll = vi.fn();
const mockUpdate = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: unknown[]) => mockGetAll(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const LOAN = {
  id: 'mtg-1',
  accountType: 'MORTGAGE',
  name: 'Home loan',
  currencyCode: 'AUD',
} as unknown as Account;

const account = (overrides: Partial<Account>): Account =>
  ({
    accountType: 'SAVINGS',
    currencyCode: 'AUD',
    isClosed: false,
    offsetLoanAccountId: null,
    currentBalance: 0,
    ...overrides,
  }) as unknown as Account;

describe('LoanOffsetPanel', () => {
  beforeEach(() => {
    mockGetAll.mockReset();
    mockUpdate.mockReset();
  });

  it('lists the linked offset accounts, their total and what they save', async () => {
    mockGetAll.mockResolvedValue([
      account({ id: 'a1', name: 'Offset', currentBalance: 30000, offsetLoanAccountId: 'mtg-1' }),
      account({
        id: 'a2',
        name: 'Everyday',
        accountType: 'CHEQUING',
        currentBalance: -200,
        offsetLoanAccountId: 'mtg-1',
      }),
    ]);
    await act(async () => {
      render(
        <LoanOffsetPanel
          account={LOAN}
          savings={{ interestSaved: 41234.5, paymentsSaved: 37 }}
        />,
      );
    });
    expect(screen.getByText('Offset')).toBeInTheDocument();
    expect(screen.getByText('Everyday')).toBeInTheDocument();
    // An overdrawn account offsets nothing, so the total is the savings alone.
    expect(screen.getByText('Offset balance').nextSibling).toHaveTextContent('30,000');
    expect(screen.getByText('Repayments saved').nextSibling).toHaveTextContent('37');
  });

  it('offers only open transaction and savings accounts in the loan currency not offsetting another loan', async () => {
    mockGetAll.mockResolvedValue([
      account({ id: 'ok', name: 'Savings ok' }),
      account({ id: 'usd', name: 'US savings', currencyCode: 'USD' }),
      account({ id: 'card', name: 'Card', accountType: 'CREDIT_CARD' }),
      account({ id: 'closed', name: 'Old savings', isClosed: true }),
      account({ id: 'other', name: 'Other offset', offsetLoanAccountId: 'loan-2' }),
    ]);
    await act(async () => {
      render(<LoanOffsetPanel account={LOAN} savings={null} />);
    });
    const options = Array.from(
      (screen.getByLabelText('Choose an account to offset') as HTMLSelectElement).options,
    ).map((o) => o.value);
    expect(options).toEqual(['', 'ok']);
  });

  it('links the chosen account to this loan and reloads the loan', async () => {
    mockGetAll.mockResolvedValue([account({ id: 'ok', name: 'Savings ok' })]);
    mockUpdate.mockResolvedValue({});
    const onChanged = vi.fn();
    await act(async () => {
      render(<LoanOffsetPanel account={LOAN} savings={null} onChanged={onChanged} />);
    });
    fireEvent.change(screen.getByLabelText('Choose an account to offset'), {
      target: { value: 'ok' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    });
    expect(mockUpdate).toHaveBeenCalledWith('ok', { offsetLoanAccountId: 'mtg-1' });
    expect(onChanged).toHaveBeenCalled();
  });

  it('unlinks an offset account', async () => {
    mockGetAll.mockResolvedValue([
      account({ id: 'a1', name: 'Offset', currentBalance: 100, offsetLoanAccountId: 'mtg-1' }),
    ]);
    mockUpdate.mockResolvedValue({});
    await act(async () => {
      render(<LoanOffsetPanel account={LOAN} savings={null} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unlink' }));
    });
    expect(mockUpdate).toHaveBeenCalledWith('a1', { offsetLoanAccountId: null });
  });

  it('says the load failed rather than showing no accounts', async () => {
    mockGetAll.mockRejectedValue(new Error('down'));
    await act(async () => {
      render(<LoanOffsetPanel account={LOAN} savings={null} />);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
  });
});
