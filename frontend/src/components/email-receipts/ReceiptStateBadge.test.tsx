import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { ReceiptStateBadge } from './ReceiptStateBadge';
import { EMAIL_RECEIPT_SHOWN_STATES } from '@/lib/email-receipts-format';
import en from '@/i18n/messages/en/emailReceipts.json';

describe('ReceiptStateBadge', () => {
  it('names the status of an email that is not in review', () => {
    render(<ReceiptStateBadge receipt={{ status: 'no_parser', displayState: null }} />);
    expect(screen.getByText('No profile')).toBeInTheDocument();
  });

  it('names what the request says for an email in review', () => {
    render(<ReceiptStateBadge receipt={{ status: 'review', displayState: 'proposed' }} />);
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
  });

  it('does not show a review email with no request state as waiting for approval', () => {
    render(<ReceiptStateBadge receipt={{ status: 'review', displayState: null }} />);
    expect(screen.getByText('Request missing')).toBeInTheDocument();
  });

  it('names a component as waiting for its repayment', () => {
    render(<ReceiptStateBadge receipt={{ status: 'component', displayState: null }} />);
    expect(screen.getByText('Waiting for its repayment')).toBeInTheDocument();
  });

  it('names an email matched to a delivery as Tracking', () => {
    const delivery = {
      id: 'd-1',
      status: 'in_transit' as const,
      transaction: { id: 'tx-9', date: '2026-12-01', amount: -42.5, currencyCode: 'USD', payeeName: 'Gadget Shop' },
    };
    render(<ReceiptStateBadge receipt={{ status: 'no_parser', displayState: null, delivery }} />);
    expect(screen.getByText('Tracking')).toBeInTheDocument();
  });

  it('says Tracking beside a receipt state that still matters, for an email that also feeds a delivery', () => {
    const delivery = {
      id: 'd-1',
      status: 'order_received' as const,
      transaction: { id: 'tx-9', date: '2026-12-01', amount: -42.5, currencyCode: 'USD', payeeName: 'Gadget Shop' },
    };
    render(<ReceiptStateBadge receipt={{ status: 'review', displayState: 'applied', delivery }} />);
    expect(screen.getByText('Applied')).toBeInTheDocument();
    expect(screen.getByText('Tracking')).toBeInTheDocument();
  });

  it('shows one pill for an email with no delivery', () => {
    render(<ReceiptStateBadge receipt={{ status: 'review', displayState: 'applied', delivery: null }} />);
    expect(screen.getByText('Applied')).toBeInTheDocument();
    expect(screen.queryByText('Tracking')).not.toBeInTheDocument();
  });

  it('has a label for every state an email can be shown in', () => {
    const labels = en.state as Record<string, string>;
    for (const state of [...EMAIL_RECEIPT_SHOWN_STATES, 'tracking']) {
      expect(labels[state], `no label for ${state}`).toBeTruthy();
    }
  });
});
