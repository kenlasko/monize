import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';

/**
 * Under an Upcoming Bills row in every style: which account the occurrence
 * takes below zero, to what balance and on which day. Written out rather than a
 * mark with a tooltip, so a phone and a screen reader get the same sentence.
 * Spans, because the Folio and Pebble rows are buttons. The words are the
 * default size's smallest step but never truncated: the account is the point.
 */
export function OverdraftNotes({ notes }: { notes: readonly string[] }) {
  return notes.map((note) => (
    <span
      key={note}
      data-testid="upcoming-bill-overdraft"
      className="mt-0.5 flex items-start gap-1 text-xs font-medium text-amber-600 dark:text-amber-400"
    >
      <ExclamationTriangleIcon aria-hidden="true" className="mt-px h-3.5 w-3.5 flex-shrink-0" />
      <span>{note}</span>
    </span>
  ));
}
