import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { InvestmentChargePills, investmentChargeGroups } from './InvestmentChargePills';
import { InvestmentTransactionCardBody } from './InvestmentTransactionListParts';
import { TransactionStatus } from '@/types/transaction';
import type { InvestmentTransaction } from '@/types/investment';

const formatCurrency = (n: number, c?: string) => `${c ?? ''} ${n.toFixed(2)}`.trim();

const charge = (over: Record<string, unknown>) => ({
  id: 'l',
  kind: 'FEE',
  amount: 0,
  categoryId: null,
  category: null,
  memo: null,
  sortOrder: 0,
  needsReview: false,
  ...over,
});

const tx = (over: Partial<InvestmentTransaction>): InvestmentTransaction =>
  ({
    id: 't1',
    accountId: 'a1',
    action: 'BUY',
    transactionDate: '2024-01-15',
    security: { symbol: 'XEQT', name: 'iShares Equity', currencyCode: 'CAD' },
    commissionCurrencyCode: 'CAD',
    quantity: 10,
    price: 500,
    commission: 0,
    totalAmount: 5000,
    status: TransactionStatus.UNRECONCILED,
    ...over,
  }) as InvestmentTransaction;

describe('InvestmentChargePills', () => {
  it('shows a Fee pill and a Tax pill with their counts and amounts (spec 6.1)', () => {
    render(
      <InvestmentChargePills
        tx={tx({
          commission: 20.3,
          charges: [
            charge({ kind: 'FEE', amount: 4.95 }),
            charge({ kind: 'FEE', amount: 0.35 }),
            charge({ kind: 'TAX', amount: 15 }),
          ] as any,
        })}
        formatCurrency={formatCurrency}
      />,
    );
    expect(screen.getByText('2 fees CAD 5.30')).toBeInTheDocument();
    expect(screen.getByText('Tax CAD 15.00')).toBeInTheDocument();
    // A trade has no gross of its own.
    expect(screen.queryByText(/Gross/)).not.toBeInTheDocument();
  });

  it('shows a distribution\'s gross and its income category beside its taxes (spec 6.3)', () => {
    render(
      <InvestmentChargePills
        tx={tx({
          action: 'DIVIDEND',
          quantity: null,
          commission: 2.5,
          totalAmount: 7.5,
          grossAmount: 10,
          incomeCategoryId: 'cat-div',
          incomeCategory: { id: 'cat-div', name: 'Dividends' },
          charges: [
            charge({ kind: 'TAX', amount: 1.5 }),
            charge({ kind: 'TAX', amount: 0.94 }),
            charge({ kind: 'TAX', amount: 0.06 }),
          ] as any,
        })}
        formatCurrency={formatCurrency}
      />,
    );
    expect(screen.getByText('Gross CAD 10.00')).toBeInTheDocument();
    expect(screen.getByText('3 taxes CAD 2.50')).toBeInTheDocument();
    expect(screen.getByText('Dividends')).toHaveAttribute('title', 'Income category');
    expect(screen.queryByText(/fee/i)).not.toBeInTheDocument();
  });

  it('shows a legacy row\'s commission as one fee', () => {
    expect(investmentChargeGroups({ commission: 9.99 })).toEqual({
      fees: { count: 1, amount: 9.99 },
      taxes: { count: 0, amount: 0 },
    });
    expect(investmentChargeGroups({ commission: -1, charges: [] })).toEqual({
      fees: { count: 0, amount: 0 },
      taxes: { count: 0, amount: 0 },
    });
  });

  it('marks a row the migration left for review', () => {
    render(
      <InvestmentChargePills
        tx={tx({
          action: 'DIVIDEND',
          commission: 2.5,
          totalAmount: 100,
          charges: [charge({ amount: 2.5, needsReview: true })] as any,
        })}
        formatCurrency={formatCurrency}
      />,
    );
    expect(screen.getByText('Review charge')).toHaveAttribute(
      'title',
      expect.stringContaining('Open it to choose what happened'),
    );
  });

  it('renders nothing for a row with no charges, no income category and nothing to review', () => {
    const { container } = render(
      <InvestmentChargePills tx={tx({ charges: [] })} formatCurrency={formatCurrency} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('names no amount when the row\'s currency is unknown', () => {
    render(
      <InvestmentChargePills
        tx={tx({
          security: null,
          commissionCurrencyCode: null,
          commission: 5,
          charges: [charge({ amount: 5 })] as any,
        })}
        formatCurrency={formatCurrency}
      />,
    );
    expect(screen.getByText(/^Fee\s*$/)).toBeInTheDocument();
  });

  it('is on the phone card as on the tier row', () => {
    render(
      <InvestmentTransactionCardBody
        tx={tx({ commission: 4.95, charges: [charge({ amount: 4.95 })] as any })}
        defaultCurrency="CAD"
        formatDate={(d) => d}
        formatCurrency={formatCurrency}
        formatQuantity={(n) => String(n)}
        actionInfo={{ label: 'Buy', shortLabel: 'Buy', color: '' }}
        onCycleStatus={() => {}}
        voidText=""
        hidden={new Set()}
      />,
    );
    expect(screen.getByTestId('investment-charge-pills')).toHaveTextContent('Fee CAD 4.95');
  });
});
