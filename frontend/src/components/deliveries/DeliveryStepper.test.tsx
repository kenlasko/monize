import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@/test/render';
import type { DeliveryEventView } from '@/types/delivery';
import { DeliveryStepper } from './DeliveryStepper';

function event(status: DeliveryEventView['status'], occurredAt: string, id: string = status): DeliveryEventView {
  return {
    id,
    status,
    occurredAt,
    source: 'email',
    detectedBy: 'rules',
    matchKind: 'tracking',
    trackingNumber: null,
    carrier: null,
    emailReceiptId: null,
    createdAt: occurredAt,
  };
}

describe('DeliveryStepper', () => {
  it('fills the steps up to the status and no further', () => {
    render(<DeliveryStepper label="Delivery" status="picked_up" events={[]} />);
    const reached = screen.getAllByRole('listitem').map((li) => li.getAttribute('data-reached'));
    expect(reached).toEqual(['true', 'true', 'true', 'false', 'false', 'false']);
  });

  it('shows the first event time under a step and none under one the emails skipped', () => {
    render(
      <DeliveryStepper
        label="Delivery"
        status="in_transit"
        events={[
          event('order_received', '2026-12-10T15:00:00Z'),
          event('in_transit', '2026-12-12T15:00:00Z', 'a'),
          event('in_transit', '2026-12-13T15:00:00Z', 'b'),
        ]}
      />,
    );
    const received = screen.getByTestId('delivery-step-order_received');
    const skipped = screen.getByTestId('delivery-step-ready_to_ship');
    const transit = screen.getByTestId('delivery-step-in_transit');
    expect(received.textContent).toMatch(/2026|12/);
    expect(skipped).toHaveAttribute('data-reached', 'true');
    expect(skipped.textContent).toBe('Ready to ship (reached)');
    expect(within(transit).getByText(/12/)).toBeInTheDocument();
    expect(transit.textContent).not.toContain('13');
    expect(screen.getByTestId('delivery-step-delivered').textContent).toBe('Delivered (not reached)');
  });
});
