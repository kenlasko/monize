import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/render';
import type { Account } from '@/types/account';
import { fundCandidates, SuperannuationFundAccounts } from './SuperannuationFundAccounts';

const upsertFund = vi.fn();
const removeFund = vi.fn();
vi.mock('@/lib/superannuation', () => ({
  superannuationApi: {
    upsertFund: (...args: unknown[]) => upsertFund(...args),
    removeFund: (...args: unknown[]) => removeFund(...args),
  },
}));

const account = (overrides: Partial<Account>): Account =>
  ({
    id: 'acc-b',
    name: 'Industry Super',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_BROKERAGE',
    isClosed: false,
    ...overrides,
  }) as Account;

describe('fundCandidates', () => {
  it('offers brokerage and standalone investment accounts, not cash halves or other types', () => {
    const accounts = [
      account({}),
      account({ id: 'acc-c', accountSubType: 'INVESTMENT_CASH' }),
      account({ id: 'acc-s', accountSubType: null }),
      account({ id: 'acc-x', accountType: 'CHEQUING', accountSubType: null }),
      account({ id: 'acc-closed', isClosed: true }),
    ];
    expect(fundCandidates(accounts).map((a) => a.id)).toEqual(['acc-b', 'acc-s']);
  });
});

describe('SuperannuationFundAccounts', () => {
  beforeEach(() => {
    upsertFund.mockReset().mockResolvedValue({});
    removeFund.mockReset().mockResolvedValue(undefined);
  });

  it('marks an account as a fund when switched on', async () => {
    const onChanged = vi.fn();
    render(<SuperannuationFundAccounts accounts={[account({})]} funds={[]} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Industry Super is a super fund' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(upsertFund).toHaveBeenCalledWith('acc-b', null);
  });

  it('unmarks a fund when switched off', async () => {
    const onChanged = vi.fn();
    render(
      <SuperannuationFundAccounts
        accounts={[account({})]}
        funds={[{ id: 'f', accountId: 'acc-b', accountName: 'Industry Super', currencyCode: 'AUD', isClosed: false, preservationDate: null }]}
        onChanged={onChanged}
      />,
    );
    expect(screen.getByText('Access date')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Industry Super is a super fund' }));
    await waitFor(() => expect(removeFund).toHaveBeenCalledWith('acc-b'));
  });

  it('says what to do with no investment account', () => {
    render(<SuperannuationFundAccounts accounts={[]} funds={[]} onChanged={vi.fn()} />);
    expect(screen.getByText('No investment accounts yet')).toBeInTheDocument();
  });
});
