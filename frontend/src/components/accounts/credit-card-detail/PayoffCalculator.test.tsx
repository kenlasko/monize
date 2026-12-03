import { describe, it, expect, vi, afterEach } from 'vitest';
import { usePreferencesStore } from '@/store/preferencesStore';
import { render, screen, fireEvent, cleanup } from '@/test/render';
import { PayoffCalculator } from './PayoffCalculator';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({ ...numberFormatMockDefaults(), formatCurrency: (a: number) => `$${a.toFixed(2)}` }),
  };
});vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ dateFormat: 'browser', datePattern: 'YYYY-MM-DD', formatDate: (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }),
}));

describe('PayoffCalculator', () => {
  it('projects a payoff for a carried balance', () => {
    render(<PayoffCalculator balance={1000} interestRate={12} currencyCode="CAD" />);
    expect(screen.getByText('Payoff Calculator')).toBeInTheDocument();
    expect(screen.getByText('Paid off in')).toBeInTheDocument();
    expect(screen.getByText('Total Interest')).toBeInTheDocument();
  });

  it('warns when the payment never clears the balance', () => {
    render(<PayoffCalculator balance={1000} interestRate={24} currencyCode="CAD" />);
    const input = screen.getByLabelText('Monthly Payment');
    fireEvent.change(input, { target: { value: '5' } });
    expect(
      screen.getByText(/never clears/),
    ).toBeInTheDocument();
  });

  it('shows a no-balance message when nothing is owed', () => {
    render(<PayoffCalculator balance={0} interestRate={19.99} currencyCode="CAD" />);
    expect(screen.getByText('This card has no balance to pay off.')).toBeInTheDocument();
  });
});

describe('PayoffCalculator: the user day', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    usePreferencesStore.setState({ preferences: null });
  });

  it.each([
    ['Pacific/Auckland', '2026-04-30T20:00:00Z', '2026-06'],
    ['UTC', '2026-04-30T20:00:00Z', '2026-05'],
  ])('%s projects the payoff month from the user today', (timezone, instant, month) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
    usePreferencesStore.setState({ preferences: { timezone } as never });
    render(<PayoffCalculator balance={100} interestRate={0} currencyCode="CAD" />);
    fireEvent.change(screen.getByLabelText('Monthly Payment'), { target: { value: '100' } });
    expect(screen.getByText(month)).toBeInTheDocument();
  });
});
