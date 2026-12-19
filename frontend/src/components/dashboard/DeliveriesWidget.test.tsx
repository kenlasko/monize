import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { DeliveriesWidget } from './DeliveriesWidget';
import type { DeliveryStatus, DeliveryView } from '@/types/delivery';

const listMock = vi.fn();
vi.mock('@/lib/deliveries', () => ({
  deliveriesApi: { list: (...args: unknown[]) => listMock(...args) },
}));

function delivery(id: string, payee: string, status: DeliveryStatus, lastEventAt: string, stale = false): DeliveryView {
  return {
    id,
    transactionId: `t-${id}`,
    status,
    lastEventAt,
    stale,
    transaction: { id: `t-${id}`, payeeName: payee },
  } as DeliveryView;
}

async function renderWidget(parentLoading = false) {
  await act(async () => {
    render(<DeliveriesWidget isLoading={parentLoading} />);
  });
}

describe('DeliveriesWidget', () => {
  beforeEach(() => {
    listMock.mockReset();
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
});
