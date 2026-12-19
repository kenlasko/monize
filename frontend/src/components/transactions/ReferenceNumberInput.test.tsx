import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRef } from 'react';
import { render, screen, fireEvent } from '@/test/render';
import { ReferenceNumberInput } from './ReferenceNumberInput';
import { useHelpStore } from '@/store/helpStore';
import { TOUR_ANCHORS, tourAnchorSelector } from '@/lib/tours/anchors';

const getManifest = vi.fn();
vi.mock('@/lib/help', () => ({ helpApi: { getManifest: () => getManifest() } }));

const HELP_TEXT =
  "The order, cheque or confirmation number. Keep a shop's order number here: Email Receipts matches shipping emails to this purchase by it, so the package's delivery is tracked on this transaction.";

beforeEach(() => {
  getManifest.mockReset();
  getManifest.mockResolvedValue({ version: '1', available: true, pages: [] });
  useHelpStore.setState(useHelpStore.getInitialState(), true);
});

describe('ReferenceNumberInput', () => {
  it('labels the field and forwards the register props and ref to the input', () => {
    const ref = createRef<HTMLInputElement>();
    const onChange = vi.fn();
    render(<ReferenceNumberInput ref={ref} name="referenceNumber" onChange={onChange} />);

    const input = screen.getByLabelText('Reference Number');
    expect(input).toHaveAttribute('name', 'referenceNumber');
    expect(input).toHaveAttribute('placeholder', 'Cheque #, confirmation #...');
    expect(ref.current).toBe(input);

    fireEvent.change(input, { target: { value: 'ORD-1234' } });
    expect(onChange).toHaveBeenCalled();
  });

  it('explains package tracking and links to the Email Receipts guide', () => {
    useHelpStore.getState().setGuideAvailable(true);
    render(<ReferenceNumberInput name="referenceNumber" />);

    const trigger = screen.getByRole('button', { name: HELP_TEXT });
    fireEvent.focus(trigger);

    const link = screen.getByRole('link', { name: 'Learn more' });
    expect(link).toHaveAttribute('href', 'https://www.monize.net/docs/email-receipts');
    fireEvent.click(link);
    expect(useHelpStore.getState().history).toEqual([{ page: 'email-receipts' }]);
  });

  it('carries the tour anchor around its label, help and input', () => {
    const { container } = render(<ReferenceNumberInput name="referenceNumber" />);
    const anchor = container.querySelector(tourAnchorSelector(TOUR_ANCHORS.transactionReferenceNumber));
    expect(anchor).not.toBeNull();
    expect(anchor).toContainElement(screen.getByLabelText('Reference Number'));
    expect(anchor).toContainElement(screen.getByRole('button', { name: HELP_TEXT }));
  });

  it('shows a validation error', () => {
    render(<ReferenceNumberInput name="referenceNumber" error="Too long" />);
    expect(screen.getByText('Too long')).toBeInTheDocument();
  });
});
