import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@/test/render';
import { BANK_ROW_ACTION } from '@/components/ai-review/ai-review-fixtures';
import { TransactionConfirmationCard } from '@/components/ai/TransactionConfirmationCard';
import type { BankRowCard } from '@/types/bank-row-decisions';
import type { PendingAction } from '@/types/ai';

const base = BANK_ROW_ACTION.preview.bankRow!;

function show(over: Partial<BankRowCard> = {}, status: PendingAction['status'] = 'pending') {
  render(
    <TransactionConfirmationCard
      action={{
        ...BANK_ROW_ACTION,
        preview: { accountName: 'Checking', bankRow: { ...base, ...over } },
        status,
      }}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
}

const valueOf = (label: string) => screen.getByText(label).nextElementSibling?.textContent ?? '';

describe('the decide_bank_row card', () => {
  it('shows both sides, what a merge does and who proposed it', () => {
    show();
    expect(screen.getByText('Merge with the bank transaction')).toBeInTheDocument();
    expect(valueOf('Account')).toBe('Checking');
    expect(valueOf('Amount')).toContain('25.00');
    expect(valueOf('From the bank')).toContain('ALLEGRO SP Z O O');
    expect(valueOf('From the bank')).toContain('REF-9');
    expect(valueOf('Your transaction')).toContain('Groceries');
    expect(valueOf('Your transaction')).toContain('Unreconciled');
    expect(valueOf('What happens')).toContain("takes the bank's date, reference and Cleared status");
    expect(valueOf('Proposed by')).toBe('Claude Desktop');
  });

  it('says a transfer keeps its date, and names the other account', () => {
    show({
      movesDate: false,
      entry: { ...base.entry, isTransfer: true, transferAccount: 'Savings', category: null },
    });
    expect(valueOf('What happens')).toContain('keeps its date');
    expect(valueOf('Your transaction')).toContain('Transfer with Savings');
  });

  it.each([
    [{ isTransfer: true, transferAccount: null }, 'Transfer'],
    [{ isSplit: true }, 'Split'],
    [{ category: null }, 'Uncategorized'],
  ])('names a transaction without one category (%#)', (entry, expected) => {
    show({ entry: { ...base.entry, ...entry } });
    expect(valueOf('Your transaction')).toContain(expected);
  });

  it('names the other decisions, and the assistant inside Monize', () => {
    show({ decision: 'except', assistantSource: 'monize', assistantName: null });
    expect(screen.getByText('Add the bank transaction to the exceptions')).toBeInTheDocument();
    expect(valueOf('What happens')).toContain('never imported');
    expect(valueOf('Proposed by')).toBe('The AI assistant in Monize');
  });

  it('names a connection without a name as one, not as the assistant inside Monize', () => {
    show({ assistantName: null });
    expect(valueOf('Proposed by')).toBe('An unnamed connection');
  });

  it('links to the transaction once applied', () => {
    show({ decision: 'keep' }, 'confirmed');
    expect(screen.getByText('Your transaction was kept')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View transaction' })).toHaveAttribute(
      'href',
      '/transactions?targetTransactionId=tx-1',
    );
  });

  it('falls back to the generic title without its preview', () => {
    render(
      <TransactionConfirmationCard
        action={{ ...BANK_ROW_ACTION, preview: {}, status: 'pending' }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByText('From the bank')).not.toBeInTheDocument();
  });
});
