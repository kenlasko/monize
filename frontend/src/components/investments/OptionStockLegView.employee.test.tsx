import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@/test/render';
import { OptionStockLegView } from './OptionStockLegView';
import { investmentsApi } from '@/lib/investments';
import type { InvestmentTransaction } from '@/types/investment';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'USD' }) };
});
vi.mock('@/lib/investments', () => ({ investmentsApi: { getTransaction: vi.fn() } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));

const api = vi.mocked(investmentsApi);

const exerciseRow = {
  id: 'tx-ex', accountId: 'a1', action: 'OPTION_EXERCISE', transactionDate: '2026-12-20',
  security: { symbol: 'ACME ESO', name: 'ACME grant', currencyCode: 'USD' },
} as unknown as InvestmentTransaction;

const leg = (over: Partial<InvestmentTransaction>) =>
  ({
    id: 'tx-buy', accountId: 'a1', action: 'BUY', transactionDate: '2026-12-20', quantity: 16, price: 350,
    totalAmount: -5600, linkedTransactionId: 'tx-ex', exerciseLeg: true, basisAdjustment: 800, amountCurrencyCode: 'USD',
    priceCurrencyCode: 'USD', security: { symbol: 'ACME', name: 'Acme Corp', currencyCode: 'USD' },
    ...over,
  }) as unknown as InvestmentTransaction;

async function renderView(transaction: InvestmentTransaction, onEditLinked = vi.fn()) {
  await act(async () => {
    render(<OptionStockLegView transaction={transaction} onEditLinked={onEditLinked} onClose={vi.fn()} />);
  });
  await waitFor(() => expect(api.getTransaction).toHaveBeenCalledWith('tx-ex'));
  return onEditLinked;
}

describe('OptionStockLegView: a row of an employee option exercise', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getTransaction.mockResolvedValue(exerciseRow);
  });

  it('reads the purchase read-only and says to delete the exercise and record it again', async () => {
    await renderView(leg({}));
    const view = screen.getByTestId('option-stock-leg-view');
    await waitFor(() =>
      expect(view).toHaveTextContent(
        'To change it, delete the exercise and record it again from Employee options.',
      ),
    );
    expect(view.querySelector('input, select')).toBeNull();
    expect(view).toHaveTextContent('Basis adjustment');
    // There is no exercise entry to open: the group is deleted whole.
    expect(screen.queryByRole('button', { name: /Edit the/ })).not.toBeInTheDocument();
  });

  it('reads the withholding expense with its amount and no basis adjustment', async () => {
    await renderView(
      leg({ action: 'MISC_EXPENSE', security: null as any, quantity: null, price: null, totalAmount: -240, basisAdjustment: null }),
    );
    const view = screen.getByTestId('option-stock-leg-view');
    await waitFor(() => expect(view).toHaveTextContent('delete the exercise and record it again'));
    expect(view).toHaveTextContent('Amount');
    expect(view).toHaveTextContent('$240.00');
    expect(view).not.toHaveTextContent('Basis adjustment');
    expect(view).not.toHaveTextContent('Quantity');
  });

  it('offers no link while the partner row is loading, so an employee row never offers the generic form', async () => {
    let resolve: (row: InvestmentTransaction) => void = () => {};
    api.getTransaction.mockReturnValue(new Promise((r) => { resolve = r; }));
    await renderView(leg({}));
    expect(screen.queryByRole('button', { name: /Edit the/ })).not.toBeInTheDocument();
    await act(async () => {
      resolve(exerciseRow);
    });
    expect(screen.getByTestId('option-stock-leg-view')).toHaveTextContent('delete the exercise and record it again');
    expect(screen.queryByRole('button', { name: /Edit the/ })).not.toBeInTheDocument();
  });

  it('offers no link when the partner row fails to load', async () => {
    api.getTransaction.mockRejectedValue(new Error('offline'));
    const onEditLinked = await renderView(leg({}));
    expect(screen.queryByRole('button', { name: /Edit the/ })).not.toBeInTheDocument();
    expect(onEditLinked).not.toHaveBeenCalled();
  });

  it('still offers the exercise link on a traded option exercise', async () => {
    api.getTransaction.mockResolvedValue({ ...exerciseRow, action: 'EXERCISE' } as InvestmentTransaction);
    await renderView(leg({}));
    expect(await screen.findByRole('button', { name: 'Edit the exercise' })).toBeInTheDocument();
  });
});
