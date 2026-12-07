import { describe, it, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';
import { render, screen, fireEvent, act } from '@/test/render';
import { ReceiptPdfAttachments } from './ReceiptPdfAttachments';
import type { EmailReceiptListItem } from '@/types/email-receipts';

const api = vi.hoisted(() => ({ attachPdfs: vi.fn() }));
vi.mock('@/lib/email-receipts-api', () => ({
  emailReceiptsApi: { receipts: { attachPdfs: api.attachPdfs } },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

type Fields = Pick<
  EmailReceiptListItem,
  'id' | 'displayState' | 'pdfCount' | 'attachmentsStatus' | 'attachmentsReason' | 'mailboxAttachPdfs'
>;

const receipt = (overrides: Partial<Fields> = {}): Fields => ({
  id: 'r-1',
  displayState: 'applied',
  pdfCount: 2,
  attachmentsStatus: null,
  attachmentsReason: null,
  mailboxAttachPdfs: true,
  ...overrides,
});

const onAttached = vi.fn();

function renderIt(fields: Fields) {
  return render(<ReceiptPdfAttachments receipt={fields} onAttached={onAttached} />);
}

describe('ReceiptPdfAttachments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing for an email whose manifest was not recorded (null), or that carries no PDF (0)', () => {
    const { container, rerender } = renderIt(receipt({ pdfCount: null }));
    expect(container).toBeEmptyDOMElement();
    rerender(<ReceiptPdfAttachments receipt={receipt({ pdfCount: 0 })} onAttached={onAttached} />);
    expect(container).toBeEmptyDOMElement();
    // An older server sends no field at all: unknown, so nothing either.
    rerender(<ReceiptPdfAttachments receipt={receipt({ pdfCount: undefined })} onAttached={onAttached} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says the PDFs are attached once the proposal is approved, before approval', () => {
    renderIt(receipt({ displayState: 'proposed', pdfCount: 1 }));
    expect(screen.getByTestId('receipt-pdfs-status')).toHaveTextContent(
      'This email carries 1 PDF. It is attached to the transaction once you approve the proposal.',
    );
    expect(screen.queryByRole('button', { name: 'Attach again' })).not.toBeInTheDocument();
  });

  it.each(['dismissed', 'expired', 'request_missing'] as const)(
    'promises nothing for a %s proposal, which can no longer be approved',
    (displayState) => {
      const { container } = renderIt(receipt({ displayState }));
      expect(container).toBeEmptyDOMElement();
    },
  );

  it('says the switch is off instead of waiting, when the mailbox attaches nothing', () => {
    renderIt(receipt({ attachmentsStatus: 'pending', mailboxAttachPdfs: false }));
    expect(screen.getByTestId('receipt-pdfs-status')).toHaveTextContent(/^Attaching PDFs is off for this mailbox/);
  });

  it('offers Attach again only while the email is approved and the switch is on', () => {
    const { rerender } = renderIt(
      receipt({ attachmentsStatus: 'failed', attachmentsReason: 'mailbox_unreachable', displayState: 'dismissed' }),
    );
    expect(screen.queryByRole('button', { name: 'Attach again' })).not.toBeInTheDocument();
    rerender(
      <ReceiptPdfAttachments
        receipt={receipt({ attachmentsStatus: 'failed', attachmentsReason: 'mailbox_unreachable', mailboxAttachPdfs: false })}
        onAttached={onAttached}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Attach again' })).not.toBeInTheDocument();
  });

  it('waits for the mailbox once approved, whether the step has not run or is pending', () => {
    const { rerender } = renderIt(receipt());
    expect(screen.getByTestId('receipt-pdfs-status')).toHaveTextContent(/^Waiting for the mailbox: the email's 2 PDFs/);
    rerender(<ReceiptPdfAttachments receipt={receipt({ attachmentsStatus: 'pending' })} onAttached={onAttached} />);
    expect(screen.getByTestId('receipt-pdfs-status')).toHaveTextContent(/^Waiting for the mailbox/);
    expect(screen.queryByRole('button', { name: 'Attach again' })).not.toBeInTheDocument();
  });

  it('says they are attached, with no retry offered', () => {
    renderIt(receipt({ attachmentsStatus: 'attached' }));
    expect(screen.getByTestId('receipt-pdfs-status')).toHaveTextContent("The email's 2 PDFs are attached to the transaction.");
    expect(screen.queryByRole('button', { name: 'Attach again' })).not.toBeInTheDocument();
  });

  it.each([
    ['partial', 'attachment_cap', /Remove one of its attachments, then press Attach again/],
    ['partial', 'part_rejected', /was over 10 MB, was not a PDF/],
    ['unavailable', 'message_gone', /no longer in the mailbox/],
    ['failed', 'mailbox_unreachable', /could not be reached after several attempts/],
  ] as const)('names why a %s outcome (%s) happened and offers Attach again', (status, reason, text) => {
    renderIt(receipt({ attachmentsStatus: status, attachmentsReason: reason }));
    expect(screen.getByTestId('receipt-pdfs-status')).toHaveTextContent(text);
    expect(screen.getByRole('button', { name: 'Attach again' })).toBeInTheDocument();
  });

  it.each([
    ['partial', 'Not every PDF was attached.'],
    ['unavailable', 'The PDFs could not be read again from the mailbox.'],
    ['failed', 'The PDFs could not be attached.'],
  ] as const)('words a %s outcome with no reason in translated copy, never the raw code', (status, text) => {
    renderIt(receipt({ attachmentsStatus: status, attachmentsReason: null }));
    expect(screen.getByTestId('receipt-pdfs-status')).toHaveTextContent(text);
  });

  it('runs Attach again and asks the dialog to reload', async () => {
    api.attachPdfs.mockResolvedValue({ busy: false, attached: 1 });
    renderIt(receipt({ attachmentsStatus: 'partial', attachmentsReason: 'attachment_cap' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Attach again' }));
    });
    expect(api.attachPdfs).toHaveBeenCalledWith('r-1');
    expect(toast.success).toHaveBeenCalledWith('The mailbox was read again; this email shows the outcome.');
    expect(onAttached).toHaveBeenCalledTimes(1);
  });

  it('says when a poll held the mailbox, so the step waits for it', async () => {
    api.attachPdfs.mockResolvedValue({ busy: true, attached: 0 });
    renderIt(receipt({ attachmentsStatus: 'unavailable', attachmentsReason: 'message_gone' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Attach again' }));
    });
    expect(toast.success).toHaveBeenCalledWith(
      'The mailbox is being checked right now; the PDFs are attached when that check finishes.',
    );
  });

  it('shows the server refusal and does not reload', async () => {
    api.attachPdfs.mockRejectedValue({ response: { data: { message: "Approve this email's proposal before attaching its PDFs." } } });
    renderIt(receipt({ attachmentsStatus: 'failed', attachmentsReason: 'mailbox_unreachable' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Attach again' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent("Approve this email's proposal before attaching its PDFs.");
    expect(onAttached).not.toHaveBeenCalled();
  });
});
