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
});
