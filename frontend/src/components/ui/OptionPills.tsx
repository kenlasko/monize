'use client';

import type { ReactNode } from 'react';
import { choiceButtonClass } from './choice-button';

interface OptionPillsProps {
  options: ReadonlyArray<{ value: string; label: string; icon?: ReactNode }>;
  isOn: (value: string) => boolean;
  onToggle: (value: string) => void;
}

/**
 * A flat list's options as pills that wrap, each switched on and off by itself.
 * `MultiSelectList` draws them for `optionStyle="pills"` and names the group.
 */
export function OptionPills({ options, isOn, onToggle }: OptionPillsProps) {
  return (
    // The padding keeps a focus ring clear of the scrolling box around it.
    <div className="flex flex-wrap gap-2 p-0.5">
      {options.map(({ value, label, icon }) => (
        <button
          key={value}
          type="button"
          aria-pressed={isOn(value)}
          title={label}
          onClick={() => onToggle(value)}
          // One weight in both states: a pill that grew when pressed would
          // move the ones after it.
          className={`inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full px-3 font-medium sm:min-h-8 ${choiceButtonClass(isOn(value))}`}
        >
          {icon != null && (
            <span aria-hidden="true" className="flex shrink-0">
              {icon}
            </span>
          )}
          <span className="truncate">{label}</span>
        </button>
      ))}
    </div>
  );
}
