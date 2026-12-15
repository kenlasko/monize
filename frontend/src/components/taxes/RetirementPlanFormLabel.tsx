'use client';

import { InfoTooltip } from '@/components/ui/InfoTooltip';

interface RetirementPlanFormLabelProps {
  text: string;
  help: string;
  /** The id of the field; absent for a `Combobox`, which is named by `aria-label`. */
  htmlFor?: string;
  /** Opens the help leftward, for a field at the right edge of the dialog. */
  align?: 'left' | 'right';
}

/** A field's label with its help beside it, above the box. */
export function RetirementPlanFormLabel({ text, help, htmlFor, align }: RetirementPlanFormLabelProps) {
  const className = 'block text-sm font-medium text-gray-700 dark:text-gray-300';
  return (
    <div className="flex items-center mb-1">
      {htmlFor ? (
        <label htmlFor={htmlFor} className={className}>
          {text}
        </label>
      ) : (
        <span className={className}>{text}</span>
      )}
      <InfoTooltip text={help} placement="bottom" align={align} usePortal />
    </div>
  );
}
