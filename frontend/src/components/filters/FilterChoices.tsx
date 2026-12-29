'use client';

import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';

interface FilterChoicesProps<V extends string> {
  /** Names the group for a screen reader. */
  ariaLabel?: string;
  options: ReadonlyArray<{ value: V; label: string }>;
  isPressed: (value: V) => boolean;
  onChoose: (value: V) => void;
}

/** A filter with one answer out of several, all in view: a period, an action. */
export function FilterChoices<V extends string>({
  ariaLabel,
  options,
  isPressed,
  onChoose,
}: FilterChoicesProps<V>) {
  return (
    <div role="group" aria-label={ariaLabel} className="grid grid-cols-2 gap-2">
      {options.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={isPressed(value)}
          onClick={() => onChoose(value)}
          className={`min-h-11 rounded-md border px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:min-h-9 ${
            isPressed(value)
              ? 'border-blue-600 bg-blue-50 font-medium text-blue-800 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-200'
              : `border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200 ${HOVER_ROW_ON_CARD}`
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
