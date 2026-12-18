import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@/test/render';
import toast from 'react-hot-toast';
import type { DeliveryView } from '@/types/delivery';

vi.mock('@/lib/deliveries', () => ({
  deliveriesApi: {
    forTransaction: vi.fn(),
    startTracking: vi.fn(),
    addEvent: vi.fn(),
    stopTracking: vi.fn(),
    removeEvent: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { deliveriesApi } from '@/lib/deliveries';
import { DeliveryProgress } from './DeliveryProgress';

const api = vi.mocked(deliveriesApi);

function delivery(overrides: Partial<DeliveryView> = {}): DeliveryView {
  return {
    id: 'd1',
    transactionId: 't1',
    trackingNumber: '1Z999AA10123456784',
    carrier: 'UPS',
    status: 'in_transit',
    statusAt: '2026-12-12T15:00:00Z',
    lastEventAt: '2026-12-12T15:00:00Z',
    stale: false,
    createdAt: '2026-12-10T15:00:00Z',
    updatedAt: '2026-12-12T15:00:00Z',
    transaction: {
      id: 't1',
      transactionDate: '2026-12-10',
      payeeName: 'Shop',
      amount: -10,
      currencyCode: 'CAD',
      accountId: 'a1',
      accountName: 'Checking',
    },
    events: [
      {
        id: 'e1',
        status: 'order_received',
        occurredAt: '2026-12-10T15:00:00Z',
        source: 'email',
        detectedBy: 'rules',
        matchKind: 'receipt',
        trackingNumber: null,
        carrier: null,
        emailReceiptId: 'r1',
        createdAt: '2026-12-10T15:00:00Z',
      },
      {
        id: 'e2',
        status: 'in_transit',
        occurredAt: '2026-12-12T15:00:00Z',
        source: 'manual',
        detectedBy: 'manual',
        matchKind: 'manual',
        trackingNumber: null,
        carrier: null,
        emailReceiptId: null,
        createdAt: '2026-12-12T15:00:00Z',
      },
    ],
    ...overrides,
  };
}

describe('DeliveryProgress', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the stepper, tracking number, carrier and events of each package', async () => {
    api.forTransaction.mockResolvedValue([delivery()]);
    render(<DeliveryProgress transactionId="t1" />);
    expect(await screen.findByTestId('delivery-stepper')).toBeInTheDocument();
    expect(api.forTransaction).toHaveBeenCalledWith('t1');
    expect(screen.getByText(/1Z999AA10123456784/)).toBeInTheDocument();
    expect(screen.getByText(/UPS/)).toBeInTheDocument();
    expect(screen.getByText(/Added by hand/)).toBeInTheDocument();
    expect(screen.getByText(/Email/)).toBeInTheDocument();
  });

  it('starts tracking from "Track delivery" when there is none', async () => {
    api.forTransaction.mockResolvedValueOnce([]).mockResolvedValue([delivery()]);
    api.startTracking.mockResolvedValue(delivery());
    const onChanged = vi.fn();
    render(<DeliveryProgress transactionId="t1" onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Track delivery' }));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'picked_up' } });
    fireEvent.change(screen.getByLabelText('Tracking number (optional)'), { target: { value: ' 1Z999AA10123456784 ' } });
    fireEvent.change(screen.getByLabelText('Carrier (optional)'), { target: { value: 'UPS' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start tracking' }));
    await waitFor(() =>
      expect(api.startTracking).toHaveBeenCalledWith({
        transactionId: 't1',
        status: 'picked_up',
        trackingNumber: '1Z999AA10123456784',
        carrier: 'UPS',
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(await screen.findByTestId('delivery-stepper')).toBeInTheDocument();
  });

  it('updates the status of a package', async () => {
    api.forTransaction.mockResolvedValue([delivery()]);
    api.addEvent.mockResolvedValue(delivery());
    render(<DeliveryProgress transactionId="t1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Update status' }));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'delivered' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save status' }));
    await waitFor(() => expect(api.addEvent).toHaveBeenCalledWith('d1', { status: 'delivered' }));
  });

  it('stops tracking only after a confirmation', async () => {
    api.forTransaction.mockResolvedValue([delivery()]);
    api.stopTracking.mockResolvedValue();
    render(<DeliveryProgress transactionId="t1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Stop tracking' }));
    expect(api.stopTracking).not.toHaveBeenCalled();
    const confirm = (await screen.findAllByRole('button', { name: 'Stop tracking' })).pop()!;
    fireEvent.click(confirm);
    await waitFor(() => expect(api.stopTracking).toHaveBeenCalledWith('d1'));
  });

  it('removes one event', async () => {
    api.forTransaction.mockResolvedValue([delivery()]);
    api.removeEvent.mockResolvedValue();
    render(<DeliveryProgress transactionId="t1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the In transit event' }));
    await waitFor(() => expect(api.removeEvent).toHaveBeenCalledWith('e2'));
  });

  it('toasts a failed change and keeps the form open', async () => {
    api.forTransaction.mockResolvedValue([]);
    api.startTracking.mockRejectedValue(new Error('boom'));
    render(<DeliveryProgress transactionId="t1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Track delivery' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start tracking' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByTestId('delivery-status-form')).toBeInTheDocument();
  });

  it('says so when the deliveries cannot be loaded', async () => {
    api.forTransaction.mockRejectedValue(new Error('down'));
    render(<DeliveryProgress transactionId="t1" />);
    expect(await screen.findByTestId('delivery-progress-error')).toBeInTheDocument();
  });

  it('shows a skeleton while the first load is pending', async () => {
    let resolve!: (value: DeliveryView[]) => void;
    api.forTransaction.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<DeliveryProgress transactionId="t1" />);
    expect(screen.getByTestId('delivery-progress-loading')).toBeInTheDocument();
    resolve([delivery()]);
    expect(await screen.findByTestId('delivery-stepper')).toBeInTheDocument();
    expect(screen.queryByTestId('delivery-progress-loading')).not.toBeInTheDocument();
  });

  it('says the load failed after a reload fails, keeping the earlier packages', async () => {
    api.forTransaction.mockResolvedValueOnce([delivery()]).mockRejectedValue(new Error('down'));
    api.removeEvent.mockResolvedValue();
    render(<DeliveryProgress transactionId="t1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the In transit event' }));
    expect(await screen.findByTestId('delivery-progress-error')).toBeInTheDocument();
    expect(screen.getByTestId('delivery-stepper')).toBeInTheDocument();
  });
});
