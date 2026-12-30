import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@/test/render';
import type { Account } from '@/types/account';
import { AccountConditionPicker } from './AccountConditionPicker';

const accounts = [
  { id: 'a1', name: 'TFSA - Cash', accountType: 'INVESTMENT', linkedAccountId: null },
  { id: 'a2', name: 'Visa', accountType: 'CREDIT_CARD', linkedAccountId: null },
] as unknown as Account[];

describe('AccountConditionPicker', () => {
  it('is announced by what it says, as the other conditions are', () => {
    const picker = (accountIds: string[]) => (
      <AccountConditionPicker accounts={accounts} accountIds={accountIds} onChange={vi.fn()} placeholder="Select accounts" />
    );
    const { rerender } = render(picker([]));
    expect(screen.getByRole('button', { name: 'Select accounts' })).toBeInTheDocument();
    rerender(picker(['a1']));
    expect(screen.getByRole('button', { name: 'TFSA - Cash' })).toBeInTheDocument();
  });
});
