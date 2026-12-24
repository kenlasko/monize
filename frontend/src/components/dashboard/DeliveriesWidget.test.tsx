import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { render } from '@/test/render';
import { DeliveriesWidget } from './DeliveriesWidget';
import toast from 'react-hot-toast';
import type { DeliveryStatus, DeliveryView } from '@/types/delivery';

const listMock = vi.fn();
const addEventMock = vi.fn();
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/deliveries', () => ({
  deliveriesApi: {
    list: (...args: unknown[]) => listMock(...args),
    addEvent: (...args: unknown[]) => addEventMock(...args),
  },
}));

function delivery(id: string, payee: string, status: DeliveryStatus, lastEventAt: string, stale = false): DeliveryView {
  return {
    id,
    transactionId: `t-${id}`,
    status,
    lastEventAt,
    trackingNumber: null,
    carrier: null,
    statusAt: lastEventAt,
    createdAt: lastEventAt,
    updatedAt: lastEventAt,
    stale,
    events: [],
    transaction: {
      id: `t-${id}`,
      transactionDate: '2026-12-01',
      payeeName: payee,
      amount: 10,
      currencyCode: 'CAD',
      accountId: 'a1',
      accountName: null,
    },
  };
}

async function renderWidget(parentLoading = false) {
  await act(async () => {
    render(<DeliveriesWidget isLoading={parentLoading} />);
  });
}

describe('DeliveriesWidget', () => {
  beforeEach(() => {
    listMock.mockReset();
    addEventMock.mockReset().mockResolvedValue(undefined);
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  it('waits for the parent without fetching', async () => {
    await renderWidget(true);
    expect(listMock).not.toHaveBeenCalled();
    expect(screen.getByText('Deliveries')).toBeInTheDocument();
  });

  it('lists packages on the way first, newest update first, then the latest delivered, leaving out stale ones', async () => {
    listMock.mockImplementation(async (state: string) =>
      state === 'active'
        ? [
            delivery('a', 'Older', 'in_transit', '2026-12-01T00:00:00Z'),
            delivery('b', 'Newer', 'out_for_delivery', '2026-12-03T00:00:00Z'),
            delivery('s', 'Stale', 'order_received', '2026-10-01T00:00:00Z', true),
          ]
        : [
            delivery('c', 'Done old', 'delivered', '2026-11-01T00:00:00Z'),
            delivery('d', 'Done new', 'delivered', '2026-12-02T00:00:00Z'),
            delivery('e', 'Quiet', 'order_received', '2026-09-01T00:00:00Z', true),
          ],
    );
    await renderWidget();
    const rows = (await screen.findAllByRole('link')).filter((l) => l.getAttribute('href')?.startsWith('/transactions'));
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Newer'),
      expect.stringContaining('Older'),
      expect.stringContaining('Done new'),
      expect.stringContaining('Done old'),
    ]);
    expect(rows[0]).toHaveAttribute('href', '/transactions?targetTransactionId=t-b');
    expect(screen.getByText('Out for delivery')).toBeInTheDocument();
    expect(screen.queryByText('Stale')).not.toBeInTheDocument();
    expect(screen.queryByText('Quiet')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Deliveries' })).toHaveAttribute('href', '/email-receipts?tab=deliveries');
  });

  it('shows a dash for an unknown payee', async () => {
    listMock.mockImplementation(async (state: string) =>
      state === 'active' ? [delivery('a', null as unknown as string, 'in_transit', '2026-12-01T00:00:00Z')] : [],
    );
    await renderWidget();
    expect(await screen.findByText('\u2014')).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    listMock.mockResolvedValue([]);
    await renderWidget();
    expect(await screen.findByText('No packages are being tracked right now')).toBeInTheDocument();
  });

  it('shows an alert when loading fails', async () => {
    listMock.mockRejectedValue(new Error('nope'));
    await renderWidget();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load your deliveries/);
  });

  it('lists an order ready for pickup on the way and a collected one among the finished', async () => {
    listMock.mockImplementation(async (state: string) =>
      state === 'active'
        ? [delivery('w', 'Counter', 'ready_for_pickup', '2026-12-03T00:00:00Z')]
        : [delivery('c', 'Picked', 'collected', '2026-12-02T00:00:00Z')],
    );
    await renderWidget();
    expect(screen.getByText('Counter')).toBeInTheDocument();
    expect(screen.getByText('Ready for pickup')).toBeInTheDocument();
    expect(screen.getByText('Picked')).toBeInTheDocument();
    expect(screen.getByText('Picked up')).toBeInTheDocument();
  });

  const waitingLists = () =>
    listMock.mockImplementation(async (state: string) =>
      state === 'active'
        ? [
            ...[1, 2, 3, 4, 5].map((n) => delivery(`n${n}`, `Newer ${n}`, 'in_transit', `2026-12-0${n}T12:00:00Z`)),
            delivery('w', 'Counter', 'ready_for_pickup', '2026-11-20T00:00:00Z'),
          ]
        : [],
    );

  it('keeps an order ready for pickup that is older than five newer ones, and lists it first', async () => {
    waitingLists();
    await renderWidget();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(within(items[0]).getByText('Counter')).toBeInTheDocument();
    expect(screen.queryByText('Newer 1')).not.toBeInTheDocument();
  });

  it('shows "Mark as picked up" only on an order ready for pickup, outside the link', async () => {
    waitingLists();
    await renderWidget();
    const buttons = screen.getAllByRole('button', { name: /^Mark as picked up/ });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName('Mark as picked up: Counter');
    expect(buttons[0]).toHaveTextContent('Mark as picked up');
    expect(buttons[0].closest('a')).toBeNull();
  });

  it('posts a collected event with no date, then reads the lists again without the skeleton', async () => {
    waitingLists();
    await renderWidget();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Mark as picked up: Counter' }));
    });
    expect(addEventMock).toHaveBeenCalledTimes(1);
    expect(addEventMock).toHaveBeenCalledWith('w', { status: 'collected' });
    expect(toast.success).toHaveBeenCalledWith('Status updated');
    expect(listMock).toHaveBeenCalledTimes(4);
    expect(document.querySelector('.animate-pulse')).toBeNull();
  });

  it('disables the button while saving, and a double click posts once', async () => {
    waitingLists();
    let finish: () => void = () => {};
    addEventMock.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await renderWidget();
    const button = screen.getByRole('button', { name: 'Mark as picked up: Counter' });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(addEventMock).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => finish());
  });

  it('stays disabled after it saved until the reload answers, so a second click adds no second event', async () => {
    waitingLists();
    await renderWidget();
    let answer: () => void = () => {};
    listMock.mockImplementation(
      () => new Promise<DeliveryView[]>((resolve) => (answer = () => resolve([]))),
    );
    const button = screen.getByRole('button', { name: 'Mark as picked up: Counter' });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(addEventMock).toHaveBeenCalledTimes(1);
    await act(async () => answer());
  });

  it('keeps the rows when the reload after a save fails', async () => {
    waitingLists();
    await renderWidget();
    listMock.mockRejectedValue(new Error('down'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Mark as picked up: Counter' }));
    });
    expect(listMock).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark as picked up: Counter' })).toBeDisabled();
  });

  it('says a failure failed and leaves the row and the lists as they were', async () => {
    waitingLists();
    addEventMock.mockRejectedValue(new Error('down'));
    await renderWidget();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Mark as picked up: Counter' }));
    });
    expect(toast.error).toHaveBeenCalledWith('down');
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Mark as picked up: Counter' })).toBeEnabled();
  });
});
