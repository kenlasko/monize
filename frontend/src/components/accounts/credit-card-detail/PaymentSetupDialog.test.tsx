import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, waitFor, fireEvent, cleanup } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import { PaymentSetupDialog } from './PaymentSetupDialog';
import type { Account } from '@/types/account';
import type { StatementCycle } from '@/types/credit-card-detail';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({ ...numberFormatMockDefaults(), formatCurrency: (a: number) => `$${a.toFixed(2)}` }),
  };
});
const mockGetAll = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: { getAll: (...a: unknown[]) => mockGetAll(...a) },
}));

const mockCreateTransfer = vi.fn();
vi.mock('@/lib/transactions', () => ({
  transactionsApi: { createTransfer: (...a: unknown[]) => mockCreateTransfer(...a) },
}));

const mockScheduledCreate = vi.fn();
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: { create: (...a: unknown[]) => mockScheduledCreate(...a) },
}));

const card = {
  id: 'cc-1',
  accountType: 'CREDIT_CARD',
  name: 'My Visa',
  currencyCode: 'CAD',
  currentBalance: -1200,
} as Account;

const cycle = { statementBalance: -1000, currencyCode: 'CAD' } as StatementCycle;

const chequing = {
  id: 'chq-1',
  accountType: 'CHEQUING',
  name: 'Everyday Chequing',
  currencyCode: 'CAD',
  isClosed: false,
} as Account;

beforeEach(() => {
  vi.clearAllMocks();
  mockGetAll.mockResolvedValue([card, chequing]);
  mockCreateTransfer.mockResolvedValue({});
  mockScheduledCreate.mockResolvedValue({});
});

async function open(props: Partial<React.ComponentProps<typeof PaymentSetupDialog>> = {}) {
  const onClose = vi.fn();
  const onComplete = vi.fn();
  await act(async () => {
    render(
      <PaymentSetupDialog
        isOpen
        onClose={onClose}
        account={card}
        cycle={cycle}
        onComplete={onComplete}
        {...props}
      />,
    );
  });
  return { onClose, onComplete };
}

describe('PaymentSetupDialog', () => {
  it('records a one-time transfer from the funding account', async () => {
    const { onClose, onComplete } = await open();
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));
    });

    expect(mockCreateTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        fromAccountId: 'chq-1',
        toAccountId: 'cc-1',
        amount: 1000, // statement balance magnitude
        fromCurrencyCode: 'CAD',
      }),
    );
    expect(onComplete).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('schedules a recurring monthly transfer', async () => {
    await open();
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'Schedule monthly' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Schedule Payment' }));
    });

    expect(mockScheduledCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'chq-1',
        transferAccountId: 'cc-1',
        isTransfer: true,
        frequency: 'MONTHLY',
        amount: -1000,
      }),
    );
  });

  it('shows a hint when there is no same-currency funding account', async () => {
    mockGetAll.mockResolvedValue([card]); // no funding account
    await open();
    await waitFor(() =>
      expect(
        screen.getByText(/No same-currency chequing, savings, or cash account/),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: 'Record Payment' })).not.toBeInTheDocument();
  });

  // A failed accounts read is not "no funding account": say so and retry.
  it('shows a retryable error, not the no-funding hint, when the accounts request fails', async () => {
    mockGetAll.mockRejectedValueOnce(new Error('500'));
    await open();
    await waitFor(() => expect(screen.getByText(/Failed to load report data/)).toBeInTheDocument());
    expect(screen.queryByText(/No same-currency chequing/)).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Record Payment' })).toBeInTheDocument());
  });
});

describe('PaymentSetupDialog: the user day', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    usePreferencesStore.setState({ preferences: null });
  });

  it.each([
    ['Pacific/Auckland', '2026-03-31T20:00:00Z', '2026-04-01'],
    ['America/Los_Angeles', '2026-04-01T03:00:00Z', '2026-03-31'],
    ['UTC', '2026-03-31T20:00:00Z', '2026-03-31'],
  ])('%s dates the payment on the user today', async (timezone, instant, day) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
    usePreferencesStore.setState({ preferences: { timezone } as never });
    await open();
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));
    });
    expect(mockCreateTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ transactionDate: day }),
    );
  });
});
