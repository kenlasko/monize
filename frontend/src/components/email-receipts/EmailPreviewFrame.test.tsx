import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@/test/render';
import { buildEmailFrameDocument } from './EmailHtmlFrame';
import { EmailPreviewFrame } from './EmailPreviewFrame';
import { FOCUS_STYLE_ID } from '@/lib/email-html-marks';

describe('EmailPreviewFrame', () => {
  it('is sandboxed with allow-same-origin only, behind the email policy, with the mark styles first', () => {
    render(<EmailPreviewFrame html='<p><mark data-mz data-mz-line="total">Total</mark></p>' title="Email" focusField={null} />);
    const frame = screen.getByTitle('Email') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    const doc = frame.getAttribute('srcdoc') ?? '';
    expect(doc.startsWith(buildEmailFrameDocument(''))).toBe(true);
    expect(doc).toContain(`<style id="${FOCUS_STYLE_ID}"></style>`);
    expect(doc.indexOf('<style>')).toBeLessThan(doc.indexOf('data-mz-line'));
  });

  /** jsdom does not load `srcdoc`: the frame's document is filled by hand, as the browser would from it. */
  function fillFrame(frame: HTMLIFrameElement) {
    const doc = frame.contentDocument!;
    doc.head.innerHTML = `<style id="${FOCUS_STYLE_ID}"></style>`;
    doc.body.innerHTML = '<p>Header</p><p><mark data-mz data-mz-value="total">9.99</mark></p>';
    const scrollTo = vi.fn();
    Object.defineProperty(doc, 'scrollingElement', { configurable: true, value: { scrollTop: 0, scrollTo } });
    return { doc, scrollTo };
  }

  it('draws the focused field and scrolls the frame, not the page, to it', async () => {
    const { rerender } = render(<EmailPreviewFrame html="<p>x</p>" title="Email" focusField={null} />);
    const frame = screen.getByTitle('Email') as HTMLIFrameElement;
    const { doc, scrollTo } = fillFrame(frame);

    await act(async () => {
      rerender(<EmailPreviewFrame html="<p>x</p>" title="Email" focusField="total" />);
    });
    expect(doc.getElementById(FOCUS_STYLE_ID)?.textContent).toContain('[data-mz-value~="total"]');
    expect(scrollTo).toHaveBeenCalledTimes(1);

    // The same field asked for again (a legend entry pressed twice) scrolls again.
    await act(async () => {
      rerender(<EmailPreviewFrame html="<p>x</p>" title="Email" focusField="total" scrollRequest={1} />);
    });
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('draws the focus again when the marked email reloads, and clears it with no field', async () => {
    const { rerender } = render(<EmailPreviewFrame html="<p>x</p>" title="Email" focusField="total" />);
    const frame = screen.getByTitle('Email') as HTMLIFrameElement;
    const { doc } = fillFrame(frame);
    await act(async () => {
      fireEvent.load(frame);
    });
    expect(doc.getElementById(FOCUS_STYLE_ID)?.textContent).toContain('total');
    await act(async () => {
      rerender(<EmailPreviewFrame html="<p>x</p>" title="Email" focusField={null} />);
    });
    expect(doc.getElementById(FOCUS_STYLE_ID)?.textContent).toBe('');
  });

  it('returns a reloaded email to where the reader had scrolled when no field is focused', async () => {
    render(<EmailPreviewFrame html="<p>x</p>" title="Email" focusField={null} />);
    const frame = screen.getByTitle('Email') as HTMLIFrameElement;
    const { doc, scrollTo } = fillFrame(frame);
    await act(async () => {
      fireEvent.load(frame);
    });
    // The frame's own scroll (to a field) is not the reader's: it is not remembered.
    (doc.scrollingElement as unknown as { scrollTop: number }).scrollTop = 999;
    await act(async () => {
      doc.dispatchEvent(new Event('scroll'));
    });
    // The reader scrolls the email with the wheel.
    (doc.scrollingElement as unknown as { scrollTop: number }).scrollTop = 420;
    await act(async () => {
      doc.dispatchEvent(new Event('wheel'));
      doc.dispatchEvent(new Event('scroll'));
    });
    // The marks moved: the frame loads a new document, which starts at the top.
    const next = fillFrame(frame);
    await act(async () => {
      fireEvent.load(frame);
    });
    expect(next.scrollTo).toHaveBeenLastCalledWith({ top: 420, behavior: 'auto' });
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  it('does nothing when the focused field marked nothing', async () => {
    const { rerender } = render(<EmailPreviewFrame html="<p>x</p>" title="Email" focusField={null} />);
    const frame = screen.getByTitle('Email') as HTMLIFrameElement;
    const { scrollTo } = fillFrame(frame);
    await act(async () => {
      rerender(<EmailPreviewFrame html="<p>x</p>" title="Email" focusField="shipping" />);
    });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
