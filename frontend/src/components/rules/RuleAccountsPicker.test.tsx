import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import type { Account } from '@/types/account';
import { RuleAccountsPicker } from './RuleAccountsPicker';

vi.mock('@/lib/saved-filters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/saved-filters')>()),
  savedFiltersApi: { getAll: vi.fn().mockResolvedValue([]) },
}));

const half = (id: string, name: string, accountSubType: string, linkedAccountId: string) =>
  ({ id, name, accountType: 'INVESTMENT', accountSubType, linkedAccountId, currencyCode: 'CAD', isClosed: false }) as Account;

describe('RuleAccountsPicker', () => {
  it('names the two halves of an investment account apart, since a rule reads one ledger or the other', async () => {
    const onChange = vi.fn();
    render(
      <RuleAccountsPicker
        accounts={[
          half('b', 'TFSA - Brokerage', 'INVESTMENT_BROKERAGE', 'c'),
          half('c', 'TFSA - Cash', 'INVESTMENT_CASH', 'b'),
        ]}
        accountIds={[]}
        onChange={onChange}
        label="Accounts"
        placeholder="All accounts"
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Accounts:/ }));
    });
    expect(screen.getByRole('checkbox', { name: /TFSA - Brokerage/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /TFSA - Cash/ }));
    expect(onChange).toHaveBeenCalledWith(['c']);
  });
});
