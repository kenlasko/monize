'use client';

import { useTranslations } from 'next-intl';
import type { EntryProblem } from '@/lib/what-if/entry';
import { WHAT_IF_MAX_CHANGES } from '@/lib/what-if/plan';

/** The planner's fields: one under another on a phone, up to four in a row. */
export const WHAT_IF_FORM_GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4';

/** What the entry still needs, said once the person tried to add it. `clash` words the change in its way. */
export function WhatIfFormProblem({ problem, clash = '' }: { problem: EntryProblem; clash?: string }) {
  const t = useTranslations('bills.whatIf');
  return (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {t(`entryProblem.${problem}`, { max: WHAT_IF_MAX_CHANGES, when: clash })}
    </p>
  );
}
