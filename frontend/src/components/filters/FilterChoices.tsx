'use client';

import { choiceButtonClass } from '@/components/ui/choice-button';

interface FilterChoicesProps<V extends string> {
  /** Names the group for a screen reader. */
  ariaLabel?: string;
  options: ReadonlyArray<{ value: V; label: string }>;
  /** The option that is no filter at all, drawn so when it is the one pressed. */
  neutral: V;
  isPressed: (value: V) => boolean;
  onChoose: (value: V) => void;
}

/** A filter with one answer out of several, all in view: a period, an action. */
export function FilterChoices<V extends string>({
  ariaLabel,
  options,
  neutral,
  isPressed,
  onChoose,
}: FilterChoicesProps<V>) {
  return (
    // In the columns the panel's pairs of fields stand in.
    <div role="group" aria-label={ariaLabel} className="grid grid-cols-2 gap-x-3 gap-y-2">
      {options.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={isPressed(value)}
          onClick={() => onChoose(value)}
          className={`min-h-11 rounded-md px-2 py-1 sm:min-h-9 ${isPressed(value) ? 'font-medium' : ''} ${choiceButtonClass(isPressed(value), value === neutral)}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
