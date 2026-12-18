import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import { DeliveryStatusReport } from './DeliveryStatusReport';
import type { DeliveryView, UnmatchedDeliveryEventView } from '@/types/delivery';

const listMock = vi.fn();
const listUnmatchedMock = vi.fn();
const linkMock = vi.fn();
const dismissMock = vi.fn();
vi.mock('@/lib/deliveries', () => ({
  deliveriesApi: {
    list: (...args: unknown[]) => listMock(...args),
    listUnmatched: (...args: unknown[]) => listUnmatchedMock(...args),
    linkEvent: (...args: unknown[]) => linkMock(...args),
    dismissEvent: (...args: unknown[]) => dismissMock(...args),
  },
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number, code = 'CAD') => `${code} ${n.toFixed(2)}`,
    }),
  };
});

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    formatDate: (d: string) => `date:${d}`,
    formatDateTime: (d: string) => `at:${d}`,
  }),
}));

function delivery(over: Partial<DeliveryView> = {}): DeliveryView {
  return {
    id: 'd1',
    transactionId: 't1',
    trackingNumber: '1Z999',
    carrier: 'UPS',
    status: 'in_transit',
    statusAt: '2026-12-02T00:00:00Z',
    lastEventAt: '2026-12-02T00:00:00Z',
    stale: false,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z',
    transaction: {
      id: 't1',
      transactionDate: '2026-12-01',
      payeeName: 'Acme',
      amount: 42.5,
      currencyCode: 'CAD',
      accountId: 'a1',
      accountName: 'Visa',
    },
    events: [
      {
        id: 'e1', status: 'order_received', occurredAt: '2026-12-01T00:00:00Z', source: 'email',
        detectedBy: 'rules', matchKind: null, trackingNumber: null, carrier: null, emailReceiptId: null,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'e2', status: 'in_transit', occurredAt: '2026-12-02T00:00:00Z', source: 'email',
        detectedBy: 'rules', matchKind: null, trackingNumber: null, carrier: null, emailReceiptId: null,
        createdAt: '2026-12-02T00:00:00Z',
      },
    ],
    ...over,
  };
}

const unmatched: UnmatchedDeliveryEventView = {
  id: 'u1',
  status: 'delivered',
  occurredAt: '2026-12-05T00:00:00Z',
  detectedBy: 'ai',
  trackingNumber: null,
  carrier: null,
  emailReceiptId: 'r1',
  email: { fromAddress: 'ship@acme.test', fromDomain: 'acme.test', subject: 'Your parcel arrived', date: '2026-12-05T00:00:00Z' },
  candidates: [
    { id: 't9', transactionDate: '2026-12-01', payeeName: null, amount: 10, currencyCode: 'CAD', accountId: 'a1', accountName: 'Visa' },
  ],
};

async function renderReport() {
  await act(async () => {
    render(<DeliveryStatusReport />);
  });
}

describe('DeliveryStatusReport', () => {
  beforeEach(() => {
    listMock.mockReset().mockResolvedValue([delivery()]);
    listUnmatchedMock.mockReset().mockResolvedValue([]);
    linkMock.mockReset().mockResolvedValue(delivery());
    dismissMock.mockReset().mockResolvedValue(undefined);
  });

  it('loads the active deliveries first and the past ones on the Past tab', async () => {
    await renderReport();
    expect(listMock).toHaveBeenCalledWith('active');
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    });
    expect(listMock).toHaveBeenCalledWith('past');
  });

  it('shows a skeleton, not the Current list, on the Past tab until it loads', async () => {
    let resolvePast!: (value: DeliveryView[]) => void;
    listMock.mockImplementation((state: string) =>
      state === 'past' ? new Promise((r) => (resolvePast = r)) : Promise.resolve([delivery()]),
    );
    await renderReport();
    expect(await screen.findAllByTestId('delivery-report-row')).toHaveLength(1);
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    });
    expect(screen.queryByTestId('delivery-report-row')).not.toBeInTheDocument();
    await act(async () => {
      resolvePast([]);
    });
    expect(await screen.findByText('No past deliveries.')).toBeInTheDocument();
  });

  it('does not carry the Current tab error over to the Past tab', async () => {
    listMock.mockImplementation((state: string) =>
      state === 'active' ? Promise.reject(new Error('down')) : new Promise(() => {}),
    );
    await renderReport();
    expect(await screen.findByText('Could not load your deliveries.')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    });
    expect(screen.queryByText('Could not load your deliveries.')).not.toBeInTheDocument();
  });

  it('shows a row with payee, amount, tracking, status and the transaction link', async () => {
    await renderReport();
    const row = await screen.findByTestId('delivery-report-row');
    expect(within(row).getByText('Acme')).toBeInTheDocument();
    expect(within(row).getByText(/CAD 42\.50/)).toBeInTheDocument();
    expect(within(row).getByText(/Tracking number 1Z999/)).toBeInTheDocument();
    expect(within(row).getByText('In transit')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: /Acme/ })).toHaveAttribute(
      'href',
      '/transactions?targetTransactionId=t1',
    );
  });

  it('shows a dash for an unknown payee', async () => {
    listMock.mockResolvedValue([delivery({ transaction: { ...delivery().transaction, payeeName: null } })]);
    await renderReport();
    const row = await screen.findByTestId('delivery-report-row');
    expect(within(row).getAllByText('\u2014').length).toBeGreaterThan(0);
  });

  it('shows the time spent in each finished status', async () => {
    await renderReport();
    const durations = await screen.findAllByTestId('delivery-report-duration');
    // Order received lasted one day; the open in-transit span runs to the load.
    expect(durations[0]).toHaveTextContent('1d 0h');
    expect(durations).toHaveLength(2);
  });

  it('reads No recent update on a stale past delivery, not on a current one', async () => {
    listMock.mockResolvedValue([delivery({ stale: true })]);
    await renderReport();
    await screen.findByTestId('delivery-report-row');
    expect(screen.queryByText('No recent update')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    });
    expect(await screen.findByText('No recent update')).toBeInTheDocument();
  });

  it('has empty states for the list and the unmatched emails', async () => {
    listMock.mockResolvedValue([]);
    await renderReport();
    expect(await screen.findByText('No packages are on the way.')).toBeInTheDocument();
    expect(screen.getByText('No unmatched delivery emails.')).toBeInTheDocument();
  });

  it('links an unmatched email to the chosen candidate, then reloads', async () => {
    listUnmatchedMock.mockResolvedValue([unmatched]);
    await renderReport();
    const row = await screen.findByTestId('delivery-unmatched-row');
    expect(within(row).getByText('Your parcel arrived')).toBeInTheDocument();
    const link = within(row).getByRole('button', { name: 'Link' });
    expect(link).toBeDisabled();
    fireEvent.change(within(row).getByLabelText('Purchase to link'), { target: { value: 't9' } });
    await act(async () => {
      fireEvent.click(link);
    });
    expect(linkMock).toHaveBeenCalledWith('u1', 't9');
    await waitFor(() => expect(listUnmatchedMock).toHaveBeenCalledTimes(2));
  });

  it('dismisses an unmatched email, then reloads', async () => {
    listUnmatchedMock.mockResolvedValue([unmatched]);
    await renderReport();
    const row = await screen.findByTestId('delivery-unmatched-row');
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Dismiss' }));
    });
    expect(dismissMock).toHaveBeenCalledWith('u1');
    await waitFor(() => expect(listUnmatchedMock).toHaveBeenCalledTimes(2));
  });
});
