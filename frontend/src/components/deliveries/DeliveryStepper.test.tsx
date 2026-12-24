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
    render(<DeliveryStepper label="Delivery" status="picked_up" path="delivery" events={[]} />);
    const reached = screen.getAllByRole('listitem').map((li) => li.getAttribute('data-reached'));
    expect(reached).toEqual(['true', 'true', 'true', 'false', 'false', 'false']);
  });

  it('shows the first event time under a step and none under one the emails skipped', () => {
    render(
      <DeliveryStepper
        label="Delivery"
        status="in_transit"
        path="delivery"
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

  const steps = () => screen.getAllByRole('listitem').map((li) => li.getAttribute('data-testid'));
  const reached = () => screen.getAllByRole('listitem').map((li) => li.getAttribute('data-reached'));

  it('draws the four steps of a store pickup, naming the second "Being prepared"', () => {
    render(<DeliveryStepper label="Pickup" status="ready_for_pickup" path="store_pickup" events={[]} />);
    expect(steps()).toEqual([
      'delivery-step-order_received',
      'delivery-step-ready_to_ship',
      'delivery-step-ready_for_pickup',
      'delivery-step-collected',
    ]);
    expect(reached()).toEqual(['true', 'true', 'true', 'false']);
    expect(screen.getByTestId('delivery-step-ready_to_ship').textContent).toBe('Being prepared (reached)');
    expect(screen.getByTestId('delivery-step-collected').textContent).toBe('Picked up (not reached)');
  });

  it('draws the six steps of a pickup point, with the carrier steps named for the carrier', () => {
    render(<DeliveryStepper label="Pickup" status="in_transit" path="pickup_point" events={[]} />);
    expect(steps()).toEqual([
      'delivery-step-order_received',
      'delivery-step-ready_to_ship',
      'delivery-step-picked_up',
      'delivery-step-in_transit',
      'delivery-step-ready_for_pickup',
      'delivery-step-collected',
    ]);
    expect(reached()).toEqual(['true', 'true', 'true', 'true', 'false', 'false']);
    expect(screen.getByTestId('delivery-step-ready_to_ship').textContent).toBe('Ready to ship (reached)');
    expect(screen.getByTestId('delivery-step-picked_up').textContent).toBe('With carrier (reached)');
  });

  it('draws a skipped step of a pickup as passed with no time', () => {
    render(
      <DeliveryStepper
        label="Pickup"
        status="collected"
        path="store_pickup"
        events={[event('order_received', '2026-12-10T15:00:00Z'), event('collected', '2026-12-12T15:00:00Z')]}
      />,
    );
    expect(reached()).toEqual(['true', 'true', 'true', 'true']);
    expect(screen.getByTestId('delivery-step-ready_for_pickup').textContent).toBe('Ready for pickup (reached)');
  });

  it('shows no delivered step for a parcel delivered to the counter before it was ready', () => {
    render(
      <DeliveryStepper
        label="Pickup"
        status="ready_for_pickup"
        path="pickup_point"
        events={[
          event('in_transit', '2026-12-10T15:00:00Z'),
          event('delivered', '2026-12-11T15:00:00Z'),
          event('ready_for_pickup', '2026-12-12T15:00:00Z'),
        ]}
      />,
    );
    expect(screen.queryByTestId('delivery-step-delivered')).not.toBeInTheDocument();
    expect(reached()).toEqual(['true', 'true', 'true', 'true', 'true', 'false']);
  });
});
