import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { DeliveryStatusBadge, rowHasDeliveries } from './DeliveryStatusBadge';

describe('DeliveryStatusBadge', () => {
  it.each([
    ['order_received', 'Order received', 'bg-gray-100'],
    ['ready_to_ship', 'Ready to ship', 'bg-purple-100'],
    ['picked_up', 'With carrier', 'bg-blue-100'],
    ['in_transit', 'In transit', 'bg-blue-100'],
    ['out_for_delivery', 'Out for delivery', 'bg-amber-100'],
    ['delivered', 'Delivered', 'bg-green-100'],
    ['ready_for_pickup', 'Ready for pickup', 'bg-amber-100'],
    ['collected', 'Picked up', 'bg-green-100'],
  ] as const)('reads the status of a single package: %s', (deliveryStatus, text, colour) => {
    const finished = deliveryStatus === 'delivered' || deliveryStatus === 'collected';
    render(<DeliveryStatusBadge transaction={{ deliveryStatus, deliveryCount: 1, deliveryDeliveredCount: finished ? 1 : 0 }} />);
    const pill = screen.getByText(text);
    expect(pill.className).toContain(colour);
    expect(pill).toHaveAccessibleName(`Delivery: ${text}`);
  });

  it('reads how many of several packages are received', () => {
    render(<DeliveryStatusBadge transaction={{ deliveryStatus: 'in_transit', deliveryCount: 2, deliveryDeliveredCount: 1 }} />);
    expect(screen.getByText('1 of 2 received')).toBeInTheDocument();
  });

  it('reads Delivered when every package is', () => {
    render(<DeliveryStatusBadge transaction={{ deliveryStatus: 'delivered', deliveryCount: 3, deliveryDeliveredCount: 3 }} />);
    expect(screen.getByText('Delivered').className).toContain('bg-green-100');
  });

  it('reads the server status as it is when every package is finished, even a pickup', () => {
    render(<DeliveryStatusBadge transaction={{ deliveryStatus: 'collected', deliveryCount: 2, deliveryDeliveredCount: 2 }} />);
    expect(screen.getByText('Picked up').className).toContain('bg-green-100');
  });

  it('reads 1 of 2 received for one waiting and one delivered, whatever the status shown', () => {
    render(<DeliveryStatusBadge transaction={{ deliveryStatus: 'ready_for_pickup', deliveryCount: 2, deliveryDeliveredCount: 1 }} />);
    expect(screen.getByText('1 of 2 received').className).toContain('bg-amber-100');
  });

  it('falls back to order received when the row carries no status', () => {
    render(<DeliveryStatusBadge transaction={{ deliveryCount: 1 }} />);
    expect(screen.getByText('Order received')).toBeInTheDocument();
  });

  it('never writes "Being prepared" on a register row, which knows no path', () => {
    render(<DeliveryStatusBadge transaction={{ deliveryStatus: 'ready_to_ship', deliveryCount: 1 }} />);
    expect(screen.getByText('Ready to ship')).toBeInTheDocument();
  });

  it('rowHasDeliveries is true only for a positive count', () => {
    expect(rowHasDeliveries({})).toBe(false);
    expect(rowHasDeliveries({ deliveryCount: 0 })).toBe(false);
    expect(rowHasDeliveries({ deliveryCount: 1 })).toBe(true);
  });
});
