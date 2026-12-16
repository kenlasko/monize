'use client';

import { useId, type ReactNode } from 'react';
import { PlusIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import { InfoTooltip } from '@/components/ui/InfoTooltip';

/** One account, limit or kind: the bordered row every list of the form draws. */
export const PLAN_FORM_ROW_CLASS =
  'relative rounded-md border border-gray-200 dark:border-gray-700 p-3 space-y-3';

interface RetirementPlanFormSectionProps {
  title: string;
  help: string;
  /** The button that adds a row, for a section that is a list. */
  add?: { label: string; onClick: () => void; disabled: boolean; fullNote: string };
  /** A guided-tour anchor (`tourAnchor(...)`) for the whole section. */
  anchorProps?: Record<string, string>;
  children: ReactNode;
}

/** A titled group of fields of the plan form, with its help beside the title. */
export function RetirementPlanFormSection({ title, help, add, anchorProps, children }: RetirementPlanFormSectionProps) {
  const titleId = useId();
  return (
    <div role="group" aria-labelledby={titleId} className="space-y-3" {...anchorProps}>
      <div className="flex items-center">
        <span id={titleId} className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          {title}
        </span>
        <InfoTooltip text={help} placement="bottom" usePortal />
      </div>
      {children}
      {add && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" className="w-full gap-1.5 sm:w-auto" onClick={add.onClick} disabled={add.disabled}>
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
            {add.label}
          </Button>
          {add.disabled && <span className="text-xs text-gray-500 dark:text-gray-400">{add.fullNote}</span>}
        </div>
      )}
    </div>
  );
}
