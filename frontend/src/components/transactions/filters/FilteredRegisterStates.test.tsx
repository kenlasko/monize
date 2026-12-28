import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { NoMatchingTransactions, RegisterLoadError, type FilterRemoval } from './FilteredRegisterStates';

const removal = (name: string, label: string, count: () => Promise<number>): FilterRemoval => ({
  name,
  label,
  count,
  onRemove: vi.fn(),
});

async function show(removals: FilterRemoval[], onClearAll = vi.fn()) {
  await act(async () => {
    render(<NoMatchingTransactions removals={removals} requestKey="k" onClearAll={onClearAll} />);
  });
  return onClearAll;
}

describe('NoMatchingTransactions', () => {
  it('offers the filter that brings back the most first, and none that brings back nothing', async () => {
    const amount = removal('amount', 'Amount', async () => 20);
    await show([
      removal('payee', 'Payee', async () => 1),
      amount,
      removal('category', 'Category', async () => 0),
      removal('search', 'Search', async () => 3),
    ]);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Remove Amount20 transactions',
      'Clear the search3 transactions',
      'Remove Payee1 transaction',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Amount' }));
    expect(amount.onRemove).toHaveBeenCalledOnce();
  });

  it('still offers a filter whose count could not be read, without a number', async () => {
    await show([removal('payee', 'Payee', async () => Promise.reject(new Error('offline')))]);
    expect(screen.getByRole('listitem')).toHaveTextContent(/^Remove Payee$/);
  });

  it('leaves clearing everything when no single filter is to blame', async () => {
    const onClearAll = await show([removal('payee', 'Payee', async () => 0), removal('tags', 'Tags', async () => 0)]);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByText('To see transactions again:')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(onClearAll).toHaveBeenCalledOnce();
  });
});

describe('RegisterLoadError', () => {
  it('announces the failure and offers another try', () => {
    const onRetry = vi.fn();
    render(<RegisterLoadError onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('These transactions could not be loaded');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
