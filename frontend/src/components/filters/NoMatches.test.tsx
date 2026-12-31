import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { NoMatches, type FilterRemoval } from './NoMatches';

const removal = (name: string, label: string, count: () => Promise<number>): FilterRemoval => ({
  name,
  label,
  count,
  onRemove: vi.fn(),
});

async function show(removals: FilterRemoval[], onClearAll = vi.fn()) {
  await act(async () => {
    render(<NoMatches removals={removals} requestKey="k" onClearAll={onClearAll} />);
  });
  return onClearAll;
}

describe('NoMatches', () => {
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

it('names the rows of a list that holds something else', async () => {
  await act(async () => {
    render(
      <NoMatches
        removals={[removal('payee', 'Payee', async () => 2)]}
        requestKey="k"
        onClearAll={vi.fn()}
        words={{ title: 'No bills match', body: 'To see them again:', count: (n) => `${n} bills` }}
      />,
    );
  });
  expect(screen.getByText('No bills match')).toBeInTheDocument();
  expect(screen.getByRole('listitem')).toHaveTextContent('Remove Payee2 bills');
});
