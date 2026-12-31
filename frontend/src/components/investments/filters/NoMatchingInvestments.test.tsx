import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import { investmentsApi } from '@/lib/investments';
import { EMPTY_CASH_FILTERS } from '@/lib/investment-register-filters';
import { transactionsApi } from '@/lib/transactions';
import { NoMatchingCash, NoMatchingTrades } from './NoMatchingInvestments';

vi.mock('@/lib/investments', () => ({ investmentsApi: { getTransactions: vi.fn() } }));
vi.mock('@/lib/transactions', () => ({ transactionsApi: { getAll: vi.fn() } }));

const items = () => screen.getAllByRole('listitem').map((li) => li.textContent);

describe('an investment register whose filters match nothing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('says how many trades each filter hides, asking with the others still on', async () => {
    vi.mocked(investmentsApi.getTransactions).mockImplementation(async (params) =>
      ({ data: [], pagination: { total: params?.action ? 2 : 7 } }) as never,
    );
    const onChange = vi.fn();
    const filters = { action: 'SELL', securityIds: ['aapl'] };
    await act(async () => {
      render(<NoMatchingTrades filters={filters} onChange={onChange} accountIds={['rrsp', 'tfsa']} />);
    });
    expect(items()).toEqual(['Remove Action7 transactions', 'Remove Symbol2 transactions']);
    expect(investmentsApi.getTransactions).toHaveBeenCalledWith(
      expect.objectContaining({ accountIds: 'rrsp,tfsa', action: 'SELL', securityIds: undefined, limit: 1 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove Action' }));
    expect(onChange).toHaveBeenCalledWith({ action: undefined, securityIds: ['aapl'] });
  });

  it('does the same for cash, the search included', async () => {
    vi.mocked(transactionsApi.getAll).mockImplementation(async (params) =>
      ({ data: [], pagination: { total: params?.search ? 0 : 3 } }) as never,
    );
    const onChange = vi.fn();
    const filters = { ...EMPTY_CASH_FILTERS, payeeIds: ['payroll'], search: 'zzz' };
    await act(async () => {
      render(<NoMatchingCash filters={filters} onChange={onChange} accountIds={['cash']} />);
    });
    expect(items()).toEqual(['Clear the search3 transactions']);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(onChange).toHaveBeenCalledWith(EMPTY_CASH_FILTERS);
  });
});
