'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { segmentLine, type LineMark, type LineMarks } from '@/lib/email-receipt-marks';

interface MarkedEmailLinesProps {
  /** The lines the profile reads (the text part's, or the HTML part's), numbered from 1 as the trace numbers them. */
  lines: readonly string[];
  marks: LineMarks;
  focusField: string | null;
  /** Bumped to scroll to the focused field again without a change of field. */
  scrollRequest?: number;
}

const NO_MARKS: readonly LineMark[] = [];

/** The fill of a whole line: the focused field's in amber, any other field's in a cool tint. */
export function markedLineClass(marks: readonly LineMark[], focusField: string | null): string {
  const lineMarks = marks.filter((mark) => mark.kind !== 'value');
  if (lineMarks.length === 0) return '';
  const classes: string[] = [];
  const focused = focusField !== null && lineMarks.some((mark) => mark.field === focusField);
  const item = lineMarks.find((mark) => mark.kind === 'item');
  if (focused) classes.push('bg-amber-100 dark:bg-amber-900/40');
  else if (item) classes.push(item.tint === 1 ? 'bg-emerald-100 dark:bg-emerald-900/40' : 'bg-emerald-50 dark:bg-emerald-950/40');
  else classes.push('bg-blue-50 dark:bg-blue-950/40');
  if (lineMarks.some((mark) => mark.kind === 'section')) {
    classes.push(
      lineMarks.some((mark) => mark.kind === 'section' && mark.field === focusField)
        ? 'outline outline-2 -outline-offset-2 outline-amber-500'
        : 'outline outline-2 -outline-offset-2 outline-violet-400 dark:outline-violet-500',
    );
  } else if (lineMarks.some((mark) => mark.kind === 'guard')) {
    classes.push('outline outline-1 -outline-offset-1 outline-dashed outline-gray-400');
  }
  return classes.join(' ');
}

/** The fill of a captured value: amber for the focused field's, blue for any other's. */
export function markedValueClass(values: readonly LineMark[], focusField: string | null): string {
  return values.some((mark) => mark.field === focusField)
    ? 'rounded-sm bg-amber-300 text-gray-900 ring-1 ring-amber-600 dark:bg-amber-500 dark:text-gray-950'
    : 'rounded-sm bg-blue-200 text-gray-900 dark:bg-blue-800 dark:text-gray-100';
}

/** A line's text with its values drawn as `<mark>`s: text only, never markup. */
export function MarkedText({ text, marks, focusField }: { text: string; marks: readonly LineMark[]; focusField: string | null }) {
  const labelled = marks.some((mark) => mark.kind === 'label');
  return (
    <span className={labelled ? 'underline decoration-blue-500 decoration-dotted decoration-2 underline-offset-2' : undefined}>
      {segmentLine(text, marks).map((segment, index) =>
        segment.values.length === 0 ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <mark key={index} data-field={segment.values.map((mark) => mark.field).join(' ')} className={markedValueClass(segment.values, focusField)}>
            {segment.text}
          </mark>
        ),
      )}
    </span>
  );
}

/**
 * The numbered lines a profile's patterns read, with what each field read
 * marked on them: every field in a cool tint, the focused one in amber and
 * scrolled into view. The numbers are the trace's, so they agree with the
 * Test panel's "Matched by" list. Every text is shown as text.
 */
export function MarkedEmailLines({ lines, marks, focusField, scrollRequest = 0 }: MarkedEmailLinesProps) {
  const t = useTranslations('emailReceipts.editor.preview');
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (focusField === null || !list) return;
    const target = list.querySelector<HTMLElement>(`[data-focus-line="true"]`);
    if (!target || typeof list.scrollTo !== 'function') return;
    // The list scrolls itself; `scrollIntoView` would also move the dialog around it.
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    list.scrollTo({
      top: Math.max(0, target.offsetTop - list.clientHeight / 2 + target.offsetHeight / 2),
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [focusField, marks, scrollRequest]);

  if (lines.length === 0) return <p className="text-sm text-gray-500 dark:text-gray-400">{t('noLines')}</p>;

  // The first line the focused field marked: where the list scrolls to.
  const focusLine =
    focusField === null
      ? null
      : ([...marks.entries()]
          .filter(([line, list]) => line > 0 && list.some((mark) => mark.field === focusField))
          .map(([line]) => line)
          .sort((a, b) => a - b)[0] ?? null);
  return (
    <ol
      ref={listRef}
      tabIndex={0}
      aria-label={t('linesLabel')}
      className="relative h-[28rem] overflow-auto rounded-lg border border-gray-200 bg-gray-50 p-2 font-mono text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 lg:h-[calc(100dvh-16rem)]"
    >
      {lines.map((line, index) => {
        const number = index + 1;
        const lineMarks = marks.get(number) ?? NO_MARKS;
        return (
          <li key={index} data-focus-line={number === focusLine ? 'true' : undefined} className={`flex gap-3 rounded-sm px-1 ${markedLineClass(lineMarks, focusField)}`}>
            <span aria-hidden="true" className="w-10 shrink-0 select-none text-right text-gray-400 dark:text-gray-500">
              {number}
            </span>
            <span className="min-w-0 whitespace-pre-wrap break-words">
              <MarkedText text={line} marks={lineMarks} focusField={focusField} />
            </span>
          </li>
        );
      })}
    </ol>
  );
}
