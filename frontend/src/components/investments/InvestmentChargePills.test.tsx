import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { InvestmentChargePills, investmentChargeGroups } from './InvestmentChargePills';
import { InvestmentTransactionCardBody } from './InvestmentTransactionListParts';
import { LinkedInvestmentRowsProvider } from './linked-investment-rows';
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

describe('the stock row of an option exercise or assignment', () => {
  const optionRow = tx({
    id: 'opt1',
    action: 'EXERCISE',
    linkedTransactionId: 'stk1',
    security: { symbol: 'TSTK271217C00060000', name: 'Call', currencyCode: 'CAD' } as any,
  });
  const stockLeg = (over: Partial<InvestmentTransaction> = {}) =>
    tx({
      id: 'stk1', action: 'BUY', linkedTransactionId: 'opt1', exerciseLeg: true, amountCurrencyCode: 'CAD',
      basisAdjustment: 350.65, ...over,
    });

  const renderLeg = (leg: InvestmentTransaction, rows: InvestmentTransaction[] = [optionRow]) =>
    render(
      <LinkedInvestmentRowsProvider value={new Map(rows.map((r) => [r.id, r]))}>
        <InvestmentChargePills tx={leg} formatCurrency={formatCurrency} />
      </LinkedInvestmentRowsProvider>,
    );

  it('is marked "From exercise of {option}" with its basis adjustment', () => {
    renderLeg(stockLeg());
    expect(screen.getByText('From exercise of TSTK271217C00060000')).toBeInTheDocument();
    expect(screen.getByTestId('basis-adjustment-pill')).toHaveTextContent('Basis adjustment CAD 350.65');
  });

  it('is marked as an assignment when its partner is one', () => {
    renderLeg(stockLeg(), [{ ...optionRow, action: 'ASSIGNMENT' } as InvestmentTransaction]);
    expect(screen.getByText('From assignment of TSTK271217C00060000')).toBeInTheDocument();
  });

  it('says what it knows when the option row is not loaded', () => {
    renderLeg(stockLeg(), []);
    expect(screen.getByText('From an option exercise or assignment')).toBeInTheDocument();
  });

  it('reads an unknown basis adjustment as unknown, and a known zero as a figure', () => {
    const { unmount } = renderLeg(stockLeg({ basisAdjustment: null }));
    expect(screen.getByTestId('basis-adjustment-pill')).toHaveTextContent('Basis adjustment unknown');
    unmount();
    renderLeg(stockLeg({ basisAdjustment: 0 }));
    expect(screen.getByTestId('basis-adjustment-pill')).toHaveTextContent('Basis adjustment CAD 0.00');
  });

  it('marks nothing on a plain purchase', () => {
    render(<InvestmentChargePills tx={tx({})} formatCurrency={formatCurrency} />);
    expect(screen.queryByTestId('option-leg-marker')).not.toBeInTheDocument();
    expect(screen.queryByTestId('basis-adjustment-pill')).not.toBeInTheDocument();
  });

  it('is marked in the phone card too', () => {
    render(
      <LinkedInvestmentRowsProvider value={new Map([[optionRow.id, optionRow]])}>
        <InvestmentTransactionCardBody
          tx={stockLeg()}
          defaultCurrency="CAD"
          formatDate={(d) => d}
          formatCurrency={formatCurrency}
          formatQuantity={String}
          actionInfo={{ label: 'Buy', shortLabel: 'Buy', color: '' }}
          onCycleStatus={() => {}}
          voidText=""
          hidden={new Set()}
        />
      </LinkedInvestmentRowsProvider>,
    );
    expect(screen.getByText('From exercise of TSTK271217C00060000')).toBeInTheDocument();
  });
});

describe('InvestmentChargePills: a cost basis adjustment', () => {
  const adjustment = (basisAdjustment: number | null) =>
    tx({
      action: 'ADJUST_COST_BASIS', quantity: 0, price: null, totalAmount: 0, amountCurrencyCode: 'CAD', basisAdjustment,
    });

  it('says the signed change at every density', () => {
    const { unmount } = render(<InvestmentChargePills tx={adjustment(-500)} formatCurrency={formatCurrency} />);
    expect(screen.getByTestId('basis-adjustment-pill')).toHaveTextContent('Basis adjustment CAD -500.00');
    unmount();
    render(<InvestmentChargePills tx={adjustment(500)} formatCurrency={formatCurrency} reviewOnly />);
    expect(screen.getByTestId('basis-adjustment-pill')).toHaveTextContent('Basis adjustment +CAD 500.00');
  });

  it('reads a missing change as unknown', () => {
    render(<InvestmentChargePills tx={adjustment(null)} formatCurrency={formatCurrency} />);
    expect(screen.getByTestId('basis-adjustment-pill')).toHaveTextContent('Basis adjustment unknown');
  });
});

describe('InvestmentChargePills: the rows of an employee option exercise', () => {
  const exerciseRow = tx({
    id: 'tx-ex',
    action: 'OPTION_EXERCISE',
    security: { symbol: 'ACME ESO', name: 'ACME grant', currencyCode: 'CAD' } as any,
    linkedTransactionId: 'tx-buy',
  });
  const group = (over: Partial<InvestmentTransaction>) =>
    tx({ linkedTransactionId: 'tx-ex', exerciseLeg: true, amountCurrencyCode: 'CAD', basisAdjustment: 800, ...over });
  const renderGroupRow = (leg: InvestmentTransaction, rows: InvestmentTransaction[] = [exerciseRow]) =>
    render(
      <LinkedInvestmentRowsProvider value={new Map(rows.map((r) => [r.id, r]))}>
        <InvestmentChargePills tx={leg} formatCurrency={formatCurrency} />
      </LinkedInvestmentRowsProvider>,
    );

  it('marks the purchase "From employee option exercise" with its basis adjustment', () => {
    renderGroupRow(group({ action: 'BUY' }));
    expect(screen.getByTestId('option-leg-marker')).toHaveTextContent('From employee option exercise');
    expect(screen.getByTestId('basis-adjustment-pill')).toHaveTextContent('Basis adjustment CAD 800.00');
  });

  it('marks the sale the same way', () => {
    renderGroupRow(group({ action: 'SELL', basisAdjustment: 0 }));
    expect(screen.getByTestId('option-leg-marker')).toHaveTextContent('From employee option exercise');
  });

  it('marks the withholding expense, with no basis adjustment to show', () => {
    renderGroupRow(group({ action: 'MISC_EXPENSE', basisAdjustment: null, security: null as any }));
    expect(screen.getByTestId('option-leg-marker')).toHaveTextContent('From employee option exercise');
    expect(screen.queryByTestId('basis-adjustment-pill')).not.toBeInTheDocument();
  });

  it('says what it knows when the exercise row is not loaded', () => {
    renderGroupRow(group({ action: 'BUY' }), []);
    expect(screen.getByTestId('option-leg-marker')).toHaveTextContent('From an option exercise or assignment');
  });

  it('marks no expense that points at nothing', () => {
    render(<InvestmentChargePills tx={tx({ action: 'MISC_EXPENSE', linkedTransactionId: null })} formatCurrency={formatCurrency} />);
    expect(screen.queryByTestId('option-leg-marker')).not.toBeInTheDocument();
  });
});
