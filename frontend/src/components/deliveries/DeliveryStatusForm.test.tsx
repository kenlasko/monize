import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@/test/render';
import { DeliveryStatusForm } from './DeliveryStatusForm';

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ timezone: 'Pacific/Auckland' }),
}));

describe('DeliveryStatusForm', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('caps the date and time at now in the preference timezone', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 2026-12-10 22:30 UTC is 11:30 the next morning in Auckland (UTC+13).
    vi.setSystemTime(new Date('2026-12-10T22:30:00Z'));
    render(
      <DeliveryStatusForm
        initialStatus="in_transit"
        submitLabel="Save"
        isSubmitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Date and time')).toHaveAttribute('max', '2026-12-11T11:30');
  });

  it('limits the tracking number and carrier to the API lengths', () => {
    render(
      <DeliveryStatusForm
        withPackageFields
        initialStatus="order_received"
        submitLabel="Start"
        isSubmitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Tracking number (optional)')).toHaveAttribute('maxlength', '60');
    expect(screen.getByLabelText('Carrier (optional)')).toHaveAttribute('maxlength', '40');
  });

  it('names the second status "Being prepared" on a store pickup and "Ready to ship" otherwise', () => {
    const { rerender } = render(
      <DeliveryStatusForm
        initialStatus="ready_to_ship"
        path="store_pickup"
        submitLabel="Save"
        isSubmitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('option', { name: 'Being prepared' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Ready for pickup' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Picked up' })).toBeInTheDocument();
    rerender(
      <DeliveryStatusForm
        initialStatus="ready_to_ship"
        path="delivery"
        submitLabel="Save"
        isSubmitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByRole('option', { name: 'Being prepared' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Ready to ship' })).toBeInTheDocument();
  });

  it.each([
    ['delivery', true],
    ['store_pickup', false],
    ['pickup_point', false],
  ] as const)('on the path %s, offers "With carrier" and "Delivered": %s', (path, offered) => {
    render(
      <DeliveryStatusForm
        initialStatus="ready_for_pickup"
        path={path}
        submitLabel="Save"
        isSubmitting={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    for (const name of ['With carrier', 'Delivered']) {
      expect(screen.queryAllByRole('option', { name })).toHaveLength(offered ? 1 : 0);
    }
    expect(screen.getByRole('option', { name: 'Picked up' })).toBeInTheDocument();
  });
});
