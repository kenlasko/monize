import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { AxiosError, AxiosHeaders } from 'axios';
import { render, screen, fireEvent, act, within } from '@/test/render';
import { LIVE_READ_DELAY_MS } from '@/hooks/useParserLiveRead';
import { ParserLivePreview } from './ParserLivePreview';
import { makeReceipt, PARSED_RECEIPT } from './email-receipts-fixtures';
import type { ReceiptParserDefinition, ReceiptTrace } from '@/types/email-receipts';

const api = vi.hoisted(() => ({ get: vi.fn(), read: vi.fn() }));
vi.mock('@/lib/email-receipts-api', () => ({
  emailReceiptsApi: { receipts: { get: api.get }, parsers: { read: api.read } },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const definition = { version: 2, total: ['Total {amount}'] } as ReceiptParserDefinition;
const receipts = [makeReceipt({ id: 'r-1', subject: 'Your order 42', fromAddress: 'shop@mail.shop.example' })];

const trace: ReceiptTrace = {
  orderId: { entry: 0, pattern: '*order {orderid}', line: { line: 0, text: 'Your order 42' }, value: { line: 0, start: 11, end: 13 } },
  reference: null,
  total: { entry: 0, pattern: 'Total {amount}', line: { line: 2, text: 'Total $9.99' }, value: { line: 2, start: 6, end: 11 } },
  paid: null,
  shipping: null,
  discount: null,
  payee: null,
  requireLine: null,
  skipIfLine: null,
  waitIfLine: null,
  items: [{ mode: 'patterns', patterns: ['{name} {amount}'], lines: [{ line: 1, text: 'Pen 1.00' }] }],
};

const detail = (over: Record<string, unknown> = {}) => ({
  ...receipts[0],
  bodyText: 'Pen 1.00\nTotal $9.99',
  bodyHtml: '<table><tr><td>Pen 1.00</td></tr><tr><td>Total</td><td>$9.99</td></tr></table>',
  lines: { text: ['Pen 1.00', 'Total $9.99'], html: ['Pen 1.00', 'Total', '$9.99'] },
  ...over,
});

const onFocusField = vi.fn();

async function renderPreview(props: Partial<Parameters<typeof ParserLivePreview>[0]> = {}) {
  await act(async () => {
    render(
      <ParserLivePreview
        receipts={receipts}
        loadFailed={false}
        receiptId="r-1"
        onReceiptChange={vi.fn()}
        definition={definition}
        payeeId=""
        focusField={null}
        onFocusField={onFocusField}
        subjectWords={['order']}
        domains={['shop.example']}
        {...props}
      />,
    );
  });
  // The email loads, then the read waits for typing to pause.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(LIVE_READ_DELAY_MS);
  });
}

const showText = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
  });
};

describe('ParserLivePreview', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    api.get.mockResolvedValue(detail());
    api.read.mockResolvedValue({ parsed: PARSED_RECEIPT, trace, outcome: 'read' });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('marks the subject words, the sender domain and the order number in the header', async () => {
    await renderPreview();
    const header = screen.getByText('Subject').closest('dl')!;
    const marks = [...header.querySelectorAll('mark')].map((mark) => [mark.textContent, mark.dataset.field]);
    expect(marks).toEqual([
      ['mail.shop.example', 'sender'],
      ['order', 'subject'],
      ['42', 'orderId'],
    ]);
  });

  it('shows the lines the profile reads, numbered, with each value marked and the focused field in amber', async () => {
    await renderPreview({ focusField: 'total' });
    await showText();
    const list = screen.getByRole('list', { name: 'The lines the profile reads, numbered' });
    const value = within(list).getByText('$9.99');
    expect(value.tagName).toBe('MARK');
    expect(value.className).toContain('bg-amber-300');
    expect(value.closest('li')?.className).toContain('bg-amber-100');
    // The item is marked as an item, not focused.
    expect(within(list).getByText('Pen 1.00').closest('li')?.className).toContain('bg-emerald');
  });

  it('keeps drawing a reading on the lines it read when the JSON stops parsing', async () => {
    let setDef: (d: ReceiptParserDefinition | null) => void = () => {};
    function Host() {
      const [d, setD] = useState<ReceiptParserDefinition | null>({ ...definition, source: 'html' } as ReceiptParserDefinition);
      setDef = setD;
      return (
        <ParserLivePreview
          receipts={receipts}
          loadFailed={false}
          receiptId="r-1"
          onReceiptChange={vi.fn()}
          definition={d}
          payeeId=""
          focusField={null}
          onFocusField={onFocusField}
          subjectWords={[]}
          domains={[]}
        />
      );
    }
    await act(async () => {
      render(<Host />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_READ_DELAY_MS);
    });
    await showText();
    await act(async () => {
      setDef(null);
    });
    // Still the three HTML lines, not the two text lines.
    const list = screen.getByRole('list', { name: 'The lines the profile reads, numbered' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  });

  it('asks the server nothing while folded away', async () => {
    await renderPreview({ paused: true });
    expect(api.read).not.toHaveBeenCalled();
  });

  it('reads the HTML lines when the profile reads the HTML part', async () => {
    await renderPreview({ definition: { ...definition, source: 'html' } as ReceiptParserDefinition });
    await showText();
    const list = screen.getByRole('list', { name: 'The lines the profile reads, numbered' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  });

  it('draws the marks into the HTML in a frame that may be scrolled but runs nothing', async () => {
    await renderPreview({ focusField: 'total' });
    const frame = screen.getByTitle('The email with what the profile reads marked') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin');
    const doc = frame.getAttribute('srcdoc') ?? '';
    expect(doc.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(doc).toContain('data-mz-value="total"');
  });

  it('names the lines of a text-part profile that the HTML does not hold', async () => {
    api.get.mockResolvedValue(detail({ bodyHtml: '<p>Something else entirely</p>' }));
    await renderPreview();
    expect(screen.getByText(/Lines 1 and 2 are marked in the Text view only/)).toBeInTheDocument();
  });

  it('lists what was read; choosing an entry focuses that field', async () => {
    await renderPreview();
    const legend = screen.getByRole('list', { name: /What the profile read/ });
    expect(within(legend).getAllByRole('button').map((button) => button.textContent)).toEqual(['Order number', 'Total', '1 item']);
    await act(async () => {
      fireEvent.click(within(legend).getByRole('button', { name: 'Total' }));
    });
    expect(onFocusField).toHaveBeenCalledWith('total');
  });

  it('keeps the last marks and says the server refused the profile as it is now, without listing problems before a save', async () => {
    api.read
      .mockResolvedValueOnce({ parsed: PARSED_RECEIPT, trace, outcome: 'read' })
      .mockRejectedValueOnce(
        new AxiosError('Bad Request', '400', undefined, undefined, {
          status: 400,
          statusText: 'Bad Request',
          data: { message: 'The parser definition is not valid: total[0]: capture_missing' },
          headers: {},
          config: { headers: new AxiosHeaders() },
        }),
      );
    // The definition is changed from outside, as the form changes it.
    let setProps: (d: ReceiptParserDefinition) => void = () => {};
    function Host() {
      const [d, setD] = useState(definition);
      setProps = setD;
      return (
        <ParserLivePreview
          receipts={receipts}
          loadFailed={false}
          receiptId="r-1"
          onReceiptChange={vi.fn()}
          definition={d}
          payeeId=""
          focusField={null}
          onFocusField={onFocusField}
          subjectWords={[]}
          domains={[]}
        />
      );
    }
    await act(async () => {
      render(<Host />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_READ_DELAY_MS);
    });
    await act(async () => {
      setProps({ version: 2, total: ['Total {amoun'] } as ReceiptParserDefinition);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_READ_DELAY_MS);
    });
    expect(screen.getByText(/marks are from an earlier version/)).toBeInTheDocument();
    // The problems are listed when the profile is saved, not while it is written.
    expect(screen.queryByText(/capture_missing|has no capture|capture/i)).not.toBeInTheDocument();
    expect(screen.queryByText('The profile definition is not valid:')).not.toBeInTheDocument();
    // The last marks are still drawn.
    expect(screen.getByTitle('The email with what the profile reads marked').getAttribute('srcdoc')).toContain('data-mz-value="total"');
  });

  it('says nothing is marked yet when the very first read is refused, without speaking of earlier marks', async () => {
    api.read.mockRejectedValue(
      new AxiosError('Bad Request', '400', undefined, undefined, {
        status: 400,
        statusText: 'Bad Request',
        data: { message: 'The parser definition is not valid: total[0]: capture_missing' },
        headers: {},
        config: { headers: new AxiosHeaders() },
      }),
    );
    await renderPreview();
    expect(screen.getByText('The server cannot read the profile as it is now, so nothing is marked yet.')).toBeInTheDocument();
    expect(screen.queryByText(/earlier version/)).not.toBeInTheDocument();
  });

  it('marks the finished parts of a profile still being written, and says only that the rest is not marked', async () => {
    api.read.mockResolvedValue({
      parsed: PARSED_RECEIPT,
      trace,
      outcome: 'read',
      setAside: [{ path: 'orderId[0]', code: 'capture_missing' }],
    });
    await renderPreview();
    expect(screen.getByText('Up to date. Parts of the profile that are not finished yet are not marked.')).toBeInTheDocument();
    // The finished parts keep their chips and their marks; nothing is shown as an error.
    const legend = screen.getByRole('list', { name: /What the profile read/ });
    expect(within(legend).getByRole('button', { name: 'Total' })).toBeInTheDocument();
    expect(screen.getByTitle('The email with what the profile reads marked').getAttribute('srcdoc')).toContain('data-mz-value="total"');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says when this profile would not read the email at all', async () => {
    api.read.mockResolvedValue({ parsed: PARSED_RECEIPT, trace, outcome: 'skip_line' });
    await renderPreview();
    expect(screen.getByRole('note')).toHaveTextContent('This profile would set this email aside');
  });

  it('says the email could not be loaded rather than showing nothing', async () => {
    api.get.mockRejectedValue(new Error('boom'));
    await renderPreview();
    expect(screen.getByRole('alert')).toHaveTextContent('This email could not be loaded.');
  });

  it('says there is nothing to choose only when the list loaded empty, and that a failed list failed', async () => {
    await renderPreview({ receipts: [], receiptId: '' });
    expect(screen.getByText('No emails are stored yet. Poll the mailbox first.')).toBeInTheDocument();
  });

  it('says the list failed rather than that there are no emails', async () => {
    await renderPreview({ receipts: null, loadFailed: true, receiptId: '' });
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText(/No emails are stored yet/)).not.toBeInTheDocument();
  });

  it('offers the stored emails, dated by the effective date', async () => {
    const onReceiptChange = vi.fn();
    await renderPreview({ receiptId: '', onReceiptChange });
    expect(screen.getByRole('option', { name: /Your order 42 from shop@mail\.shop\.example/ })).toBeInTheDocument();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'r-1' } });
    });
    expect(onReceiptChange).toHaveBeenCalledWith('r-1');
    expect(api.get).not.toHaveBeenCalled();
  });
});
