import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { StatementPanel } from './StatementPanel';
import type { StatementCycle } from '@/types/credit-card-detail';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({ ...numberFormatMockDefaults(), formatCurrency: (a: number) => `$${a.toFixed(2)}` }),
  };
});vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ dateFormat: 'browser', datePattern: 'YYYY-MM-DD', formatDate: (d: Date) => `${d.getMonth() + 1}/${d.getDate()}` }),
}));

const cycle: StatementCycle = {
  accountId: 'cc-1',
  currencyCode: 'CAD',
  cycleStart: '2026-06-10',
  cycleEnd: '2026-07-09',
  lastSettlementDate: '2026-06-10',
  nextSettlementDate: '2026-07-10',
  daysUntilSettlement: 2,
  paymentDueDate: '2026-07-15',
  daysUntilPaymentDue: 7,
  statementBalance: -1000,
  statementBalanceDate: '2026-06-08',
  amountPaidSinceStatement: 200,
  expensesSinceStatement: 350,
  currentBalance: -1200,
};

describe('StatementPanel', () => {
  it('renders the cycle window and statement figures as magnitudes', () => {
    render(<StatementPanel cycle={cycle} isLoading={false} />);
    expect(screen.getByText('Current Statement Cycle')).toBeInTheDocument();
    expect(screen.getByText(/Cycle:/)).toBeInTheDocument();
    expect(screen.getByText('$1000.00')).toBeInTheDocument(); // abs statement balance
    expect(screen.getByText('$200.00')).toBeInTheDocument();
    expect(screen.getByText('Expenses Since Statement')).toBeInTheDocument();
    expect(screen.getByText('$350.00')).toBeInTheDocument(); // expenses since statement
    expect(screen.getByText('7 days remaining')).toBeInTheDocument();
    expect(screen.getByText('Settles in 2 days')).toBeInTheDocument();
  });

  it('renders the unavailable hint when there is no cycle', () => {
    render(<StatementPanel cycle={null} isLoading={false} />);
    expect(screen.getByText('Statement cycle unavailable')).toBeInTheDocument();
  });

  it('renders a loading placeholder', () => {
    const { container } = render(<StatementPanel cycle={null} isLoading={true} />);
    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
  });

  it('handles a missing due date', () => {
    render(
      <StatementPanel
        cycle={{ ...cycle, paymentDueDate: null, daysUntilPaymentDue: null }}
        isLoading={false}
      />,
    );
    expect(screen.getByText('No due date set')).toBeInTheDocument();
  });

  it('shows a retry error, not the settlement hint, when the load failed', () => {
    const onRetry = vi.fn();
    render(<StatementPanel cycle={null} isLoading={false} loadFailed onRetry={onRetry} />);
    expect(screen.queryByText('Statement cycle unavailable')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});
