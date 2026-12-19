import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import { TOUR_ANCHORS, tourAnchorSelector } from '@/lib/tours/anchors';
import type { DeliveryView, UnmatchedDeliveryEventView } from '@/types/delivery';
import { DeliveriesTab } from './DeliveriesTab';

vi.mock('recharts', async () => (await import('@/test/recharts-mock')).rechartsMock());

// jsdom measures nothing, so the real donut never lays out its boxes: the stub
// lists each slice with the text its box would carry.
vi.mock('@/components/dashboard/DonutCalloutChart', () => ({
  DonutCalloutChart: ({
    slices,
    label,
    formatValue,
  }: {
    slices: { key: string; name: string; value: number; color: string }[];
    label: string;
    formatValue: (value: number, slice: unknown) => string;
  }) => (
    <ul aria-label={label} data-testid="donut">
      {slices.map((slice) => (
        <li key={slice.key} data-color={slice.color}>
          {`${slice.name}: ${formatValue(slice.value, slice)}`}
        </li>
      ))}
    </ul>
  ),
}));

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
      formatNumber: (n: number, decimals = 2) => n.toFixed(decimals),
      formatPercent: (n: number, decimals = 2) => `${n.toFixed(decimals)} pct`,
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

const delivered = delivery({
  id: 'd2',
  status: 'delivered',
  statusAt: '2026-12-04T00:00:00Z',
  lastEventAt: '2026-12-04T00:00:00Z',
  transaction: { ...delivery().transaction, id: 't2', payeeName: 'Bolt Shop' },
  events: [
    ...delivery().events,
    {
      id: 'e3', status: 'delivered', occurredAt: '2026-12-04T00:00:00Z', source: 'manual',
      detectedBy: 'manual', matchKind: null, trackingNumber: null, carrier: null, emailReceiptId: null,
      createdAt: '2026-12-04T00:00:00Z',
    },
  ],
});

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

function listsAre(active: DeliveryView[], past: DeliveryView[]) {
  listMock.mockImplementation((state: string) => Promise.resolve(state === 'active' ? active : past));
}

async function renderTab() {
  await act(async () => {
    render(<DeliveriesTab />);
  });
}

describe('DeliveriesTab', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
    listsAre([delivery()], [delivered]);
    listUnmatchedMock.mockReset().mockResolvedValue([]);
    linkMock.mockReset().mockResolvedValue(delivery());
    dismissMock.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows placeholders until both lists arrive', async () => {
    listMock.mockImplementation(() => new Promise(() => {}));
    await renderTab();
    expect(screen.getByTestId('deliveries-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('delivery-package-card')).not.toBeInTheDocument();
  });

  it('reads the current and past lists together', async () => {
    await renderTab();
    expect(listMock).toHaveBeenCalledWith('active');
    expect(listMock).toHaveBeenCalledWith('past');
  });

  it('says a failed load failed, never that nothing is tracked, and retries', async () => {
    listMock.mockRejectedValue(new Error('down'));
    await renderTab();
    expect(screen.getByText('Could not load your deliveries.')).toBeInTheDocument();
    expect(screen.queryByText('No packages tracked yet')).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('delivery-stat-tile')).toHaveLength(0);
    listsAre([delivery()], []);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    });
    expect(await screen.findAllByTestId('delivery-package-card')).toHaveLength(1);
  });

  it('shows the guide-linked empty state, and no tiles or charts, when nothing is tracked', async () => {
    listsAre([], []);
    await renderTab();
    expect(screen.getByText('No packages tracked yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'How this works' })).toHaveAttribute(
      'href',
      'https://www.monize.net/docs/deliveries',
    );
    expect(screen.queryAllByTestId('delivery-stat-tile')).toHaveLength(0);
    expect(screen.queryByTestId('donut')).not.toBeInTheDocument();
    expect(document.querySelector(tourAnchorSelector(TOUR_ANCHORS.deliveriesList))).not.toBeNull();
  });

  it('counts the packages in coloured tiles', async () => {
    await renderTab();
    const tiles = screen.getAllByTestId('delivery-stat-tile');
    expect(tiles).toHaveLength(5);
    const tile = (name: string) => screen.getByRole('article', { name });
    expect(within(tile('In transit')).getByText('1')).toBeInTheDocument();
    expect(within(tile('Out for delivery')).getByText('0')).toBeInTheDocument();
    expect(within(tile('Awaiting shipment')).getByText('0')).toBeInTheDocument();
    expect(within(tile('Delivered, last 30 days')).getByText('1')).toBeInTheDocument();
    expect(within(tile('Needs attention')).getByText('0')).toBeInTheDocument();
    expect(tile('In transit').getAttribute('style')).toContain('var(--chart-primary)');
  });

  it('leaves Needs attention unknown while the unmatched emails cannot be read', async () => {
    listUnmatchedMock.mockRejectedValue(new Error('down'));
    await renderTab();
    const tile = screen.getByRole('article', { name: 'Needs attention' });
    expect(within(tile).getByText('—')).toBeInTheDocument();
    expect(within(tile).getByText('The unmatched emails could not be loaded.')).toBeInTheDocument();
  });

  it('labels each slice of the status donut in its status colour', async () => {
    await renderTab();
    const donut = screen.getByTestId('donut');
    const slice = within(donut).getByText('In transit: 1 package (100 pct)');
    expect(slice).toHaveAttribute('data-color', 'var(--chart-primary)');
  });

  it('gives the order-to-door average over the delivered packages', async () => {
    await renderTab();
    expect(screen.getByTestId('deliveries-time-to-deliver')).toHaveTextContent('Order to door: 3.0 days on average');
  });

  it('draws a package card with the purchase, its status and the time in each status', async () => {
    await renderTab();
    const card = screen.getByTestId('delivery-package-card');
    expect(within(card).getByText('Acme')).toBeInTheDocument();
    expect(within(card).getByText(/CAD 42\.50/)).toBeInTheDocument();
    expect(within(card).getByText(/Tracking number 1Z999/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Acme/ })).toHaveAttribute('href', '/transactions?targetTransactionId=t1');
    expect(within(card).getByTestId('delivery-stepper')).toBeInTheDocument();
    const durations = within(card).getAllByTestId('delivery-event-duration');
    // Order received lasted a day; the open in-transit stay runs to the load.
    expect(durations[0]).toHaveTextContent('1d 0h');
    expect(durations[1]).toHaveTextContent('8d 0h');
    expect(card.getAttribute('style')).toContain('var(--chart-primary)');
  });

  it('gives each package its whole journey: delivered in, or on the way for, and none for a quiet one', async () => {
    listsAre([delivery()], [delivered, delivery({ id: 'd3', stale: true })]);
    await renderTab();
    // Ordered 12-01, still in transit at the 12-10 load.
    expect(screen.getByTestId('delivery-total-time')).toHaveTextContent('On the way for 9d 0h');
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    });
    // Ordered 12-01, delivered 12-04; the quiet package has no known end, so no figure.
    const totals = screen.getAllByTestId('delivery-total-time');
    expect(totals).toHaveLength(1);
    expect(totals[0]).toHaveTextContent('Delivered in 3d 0h');
  });

  it('switches to the Past list without reading again, marking a quiet package', async () => {
    listsAre([delivery()], [delivered, delivery({ id: 'd3', stale: true })]);
    await renderTab();
    expect(screen.queryByText('No recent update')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    });
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(screen.getAllByTestId('delivery-package-card')).toHaveLength(2);
    expect(screen.getByText('No recent update')).toBeInTheDocument();
    expect(screen.getByText('Bolt Shop')).toBeInTheDocument();
  });

  it('says so when one list is empty', async () => {
    listsAre([], [delivered]);
    await renderTab();
    expect(screen.getByText('No packages are on the way.')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Past' }));
    });
    expect(screen.getAllByTestId('delivery-package-card')).toHaveLength(1);
  });

  it('puts the tour anchors on the tiles, the donut, the list and the unmatched emails', async () => {
    await renderTab();
    for (const id of [
      TOUR_ANCHORS.deliveriesSummary,
      TOUR_ANCHORS.deliveriesStatusChart,
      TOUR_ANCHORS.deliveriesList,
      TOUR_ANCHORS.deliveriesUnmatched,
    ]) {
      expect(document.querySelector(tourAnchorSelector(id))).not.toBeNull();
    }
  });

  it('retries the unmatched emails on their own', async () => {
    listUnmatchedMock.mockRejectedValueOnce(new Error('down'));
    await renderTab();
    expect(screen.getByText('Could not load the unmatched emails.')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    });
    expect(screen.getByText('No unmatched delivery emails.')).toBeInTheDocument();
  });

  it('links an unmatched email to the chosen purchase, then reads both lists again', async () => {
    listUnmatchedMock.mockResolvedValue([unmatched]);
    await renderTab();
    const row = screen.getByTestId('delivery-unmatched-row');
    expect(within(row).getByText('Your parcel arrived')).toBeInTheDocument();
    const link = within(row).getByRole('button', { name: 'Link' });
    expect(link).toBeDisabled();
    fireEvent.change(within(row).getByLabelText('Purchase to link'), { target: { value: 't9' } });
    await act(async () => {
      fireEvent.click(link);
    });
    expect(linkMock).toHaveBeenCalledWith('u1', 't9');
    await waitFor(() => expect(listUnmatchedMock).toHaveBeenCalledTimes(2));
    expect(listMock).toHaveBeenCalledTimes(4);
  });

  it('dismisses an unmatched email, then reads it again', async () => {
    listUnmatchedMock.mockResolvedValue([unmatched]);
    await renderTab();
    const row = screen.getByTestId('delivery-unmatched-row');
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Dismiss' }));
    });
    expect(dismissMock).toHaveBeenCalledWith('u1');
    await waitFor(() => expect(listUnmatchedMock).toHaveBeenCalledTimes(2));
  });

  it('counts a full unmatched list as at least that many', async () => {
    listUnmatchedMock.mockResolvedValue(Array.from({ length: 50 }, (_, i) => ({ ...unmatched, id: `u${i}`, candidates: [] })));
    await renderTab();
    const tile = screen.getByRole('article', { name: 'Needs attention' });
    expect(within(tile).getByText('50+')).toBeInTheDocument();
  });
});
