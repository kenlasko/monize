import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/render';
import { InvestmentPebbleInspector } from './InvestmentPebbleInspector';
import { LinkedInvestmentRowsProvider } from '../linked-investment-rows';
import { TransactionStatus } from '@/types/transaction';
import type { InvestmentTransaction } from '@/types/investment';

/** The sidebar of the stock row an option exercise wrote: its origin and basis adjustment. */

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'CAD' }) };
});

const formatCurrency = (n: number, c?: string) => `${c ?? ''} ${n.toFixed(2)}`.trim();

const optionRow = {
  id: 'opt1',
  action: 'EXERCISE',
  security: { symbol: 'TSTK271217C00060000', name: 'Call', currencyCode: 'CAD' },
} as unknown as InvestmentTransaction;

const leg = (over: Partial<InvestmentTransaction>): InvestmentTransaction =>
  ({
    id: 'stk1',
    accountId: 'a1',
    action: 'BUY',
    transactionDate: '2027-12-17',
    security: { symbol: 'TSTK', name: 'Test Stock', currencyCode: 'CAD' },
    amountCurrencyCode: 'CAD',
    commissionCurrencyCode: 'CAD',
    quantity: 100,
    price: 60,
    commission: 0,
    totalAmount: -6000,
    status: TransactionStatus.UNRECONCILED,
    linkedTransactionId: 'opt1',
    exerciseLeg: true,
    ...over,
  }) as InvestmentTransaction;

function renderInspector(tx: InvestmentTransaction) {
  render(
    <LinkedInvestmentRowsProvider value={new Map([['opt1', optionRow]])}>
      <InvestmentPebbleInspector
        tx={tx}
        actionInfo={{ label: 'Buy', shortLabel: 'Buy', color: '' }}
        accountName="RRSP"
        defaultCurrency="CAD"
        formatCurrency={formatCurrency}
        formatQuantity={String}
        onCycleStatus={() => {}}
      />
    </LinkedInvestmentRowsProvider>,
  );
}

describe('InvestmentPebbleInspector, the stock row of an exercise', () => {
  it('names the option it came from and shows the basis adjustment', () => {
    renderInspector(leg({ basisAdjustment: 350.65 }));
    expect(screen.getAllByText('From exercise of TSTK271217C00060000').length).toBeGreaterThan(0);
    expect(screen.getByText('Basis adjustment')).toBeInTheDocument();
    expect(screen.getByText(/350\.65/)).toBeInTheDocument();
  });

  it('shows an unknown basis adjustment as Unknown', () => {
    renderInspector(leg({ basisAdjustment: null }));
    expect(screen.getByText('Unknown')).toBeInTheDocument();
  });

  it("shows a cost basis adjustment's signed change once", () => {
    renderInspector(
      leg({
        action: 'ADJUST_COST_BASIS', quantity: 0, price: null, totalAmount: 0, linkedTransactionId: null,
        exerciseLeg: undefined, basisAdjustment: 500,
      }),
    );
    expect(screen.getByText('Basis adjustment')).toBeInTheDocument();
    expect(screen.getByText('+CAD 500.00')).toBeInTheDocument();
    expect(screen.queryByTestId('basis-adjustment-pill')).not.toBeInTheDocument();
  });

  it('shows neither row on a plain purchase', () => {
    renderInspector(leg({ linkedTransactionId: null }));
    expect(screen.queryByText('Basis adjustment')).not.toBeInTheDocument();
    expect(screen.queryByText('Written by')).not.toBeInTheDocument();
  });
});
