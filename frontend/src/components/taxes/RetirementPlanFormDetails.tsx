'use client';

import { useState, type ReactNode } from 'react';

interface RetirementPlanFormDetailsProps {
  label: string;
  /** What the folded fields hold, shown while they are folded; empty when nothing is set. */
  closedNote?: string;
  /** Open from the start: the fields already hold something. */
  defaultOpen: boolean;
  /** An error inside must be seen, so the fields stay open while there is one. */
  hasError?: boolean;
  children: ReactNode;
}

/**
 * The optional fields of one row of the plan form, folded until asked for.
 * The state is ours rather than the element's (ui-conventions.md, "A
 * `<details>` disclosure is controlled").
 */
export function RetirementPlanFormDetails({
  label,
  closedNote,
  defaultOpen,
  hasError = false,
  children,
}: RetirementPlanFormDetailsProps) {
  const [opened, setOpened] = useState(defaultOpen);
  const open = opened || hasError;
  return (
    <details open={open} onToggle={(event) => setOpened(event.currentTarget.open)}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          setOpened(!open);
        }}
        className="w-fit cursor-pointer rounded text-sm font-medium text-blue-600 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-blue-400 dark:hover:text-blue-300"
      >
        {label}
        {!open && closedNote && (
          <span className="ml-2 font-normal text-gray-500 dark:text-gray-400">{closedNote}</span>
        )}
      </summary>
      <div className="mt-3 space-y-3">{children}</div>
    </details>
  );
}
