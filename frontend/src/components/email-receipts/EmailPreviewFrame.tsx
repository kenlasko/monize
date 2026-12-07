'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { buildEmailFrameDocument } from '@/components/email-receipts/EmailHtmlFrame';
import { FOCUS_STYLE_ID, focusSelector, focusStyles, markStyles } from '@/lib/email-html-marks';

interface EmailPreviewFrameProps {
  /** The email's HTML with the editor's marks drawn in (`markEmailHtml`). Hostile input: data for the frame only. */
  html: string;
  title: string;
  /** The field whose marks are drawn strongly and scrolled into view; null for none. */
  focusField: string | null;
  /** Bumped to scroll to the focused field again without a change of field (a legend chip pressed twice). */
  scrollRequest?: number;
}

/**
 * The profile editor's view of an email's HTML, with what each pattern reads
 * marked in it. The ONE frame in this tree that is not `sandbox=""`:
 *
 * - `sandbox="allow-same-origin"` and no other token. With no
 *   `allow-scripts`, nothing in the email runs, so the shared origin gives the
 *   email nothing. It lets THIS page reach into the frame's document to scroll
 *   the focused field's mark into view and to swap the focus rules without
 *   reloading the email (decision Q1 of
 *   `docs/future-plans/email-receipt-live-preview.md`).
 * - The document starts with the same policy as `EmailHtmlFrame`
 *   (`buildEmailFrameDocument`): nothing remote loads, inline styles only.
 * - `EmailHtmlFrame.test.tsx` holds that this file alone carries the token and
 *   that no file in the tree says `allow-scripts`.
 *
 * The receipt detail dialog keeps `EmailHtmlFrame` and its empty sandbox.
 */
/** How long after the reader's own input a scroll of the frame is still theirs. */
const READER_INPUT_MS = 1000;

export function EmailPreviewFrame({ html, title, focusField, scrollRequest = 0 }: EmailPreviewFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Where the reader had scrolled the email: a reload (the marks moved) with no field to go to returns there.
  const readerScroll = useRef(0);
  // The focus rules start empty: a change of field rewrites them in place, never the document.
  const srcDoc = useMemo(
    () =>
      buildEmailFrameDocument(`<style>${markStyles()}</style><style id="${FOCUS_STYLE_ID}"></style>${html}`),
    [html],
  );

  const applyFocus = useCallback((scroll: boolean, reloaded = false) => {
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    const style = doc.getElementById(FOCUS_STYLE_ID);
    if (style) style.textContent = focusStyles(focusField);
    const scroller = doc.scrollingElement;
    if (!scroller || typeof scroller.scrollTo !== 'function') return;
    const target = scroll && focusField !== null ? doc.querySelector(focusSelector(focusField)) : null;
    if (!target) {
      // Nothing to bring into view: a new document goes back to where the reader was.
      if (reloaded) scroller.scrollTo({ top: readerScroll.current, behavior: 'auto' });
      return;
    }
    // The frame's own document scrolls, not `scrollIntoView`, which would scroll the dialog around it too.
    const rect = target.getBoundingClientRect();
    const height = doc.defaultView?.innerHeight ?? 0;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    scroller.scrollTo({
      top: Math.max(0, scroller.scrollTop + rect.top - height / 2 + rect.height / 2),
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [focusField]);

  // A new field (or the same one asked for again) is drawn and brought into view.
  useEffect(() => {
    applyFocus(true);
  }, [applyFocus, scrollRequest]);

  return (
    <iframe
      ref={frameRef}
      title={title}
      sandbox="allow-same-origin"
      srcDoc={srcDoc}
      referrerPolicy="no-referrer"
      // A new document (the pattern being typed moved the marks) starts without the focus rules.
      onLoad={() => {
        applyFocus(true, true);
        const doc = frameRef.current?.contentDocument;
        if (!doc) return;
        // Only the reader's own scrolling is remembered, never the frame's scroll to a field:
        // a scroll counts when it follows a wheel, a touch, a key or a pointer within a moment.
        let lastInput = 0;
        const input = () => {
          lastInput = Date.now();
        };
        for (const type of ['wheel', 'touchstart', 'touchmove', 'keydown', 'pointerdown'] as const) {
          doc.addEventListener(type, input, { passive: true });
        }
        doc.addEventListener('scroll', () => {
          if (Date.now() - lastInput < READER_INPUT_MS) readerScroll.current = doc.scrollingElement?.scrollTop ?? 0;
        });
      }}
      className="h-[28rem] w-full resize-y rounded-lg border border-gray-200 bg-white dark:border-gray-700 lg:h-[calc(100dvh-16rem)]"
    />
  );
}
