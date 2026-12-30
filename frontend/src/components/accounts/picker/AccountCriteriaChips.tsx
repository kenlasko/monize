'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/20/solid';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import type { AccountFacetName, AccountFacets } from '@/lib/account-scope';
import { cn } from '@/lib/utils';
import { withCriterion, type AccountCriterion } from './account-criteria';
import { useAccountFacetText } from './useAccountFacetText';

/**
 * The account picker's criteria: one line of choices, each opening its tick
 * boxes under the line, so the accounts they narrow stay in view below.
 */
export function AccountCriteriaChips({
  criteria,
  facets,
  onChange,
}: {
  criteria: readonly AccountCriterion[];
  facets: AccountFacets;
  onChange: (facets: AccountFacets) => void;
}) {
  const t = useTranslations('common');
  const { valueText } = useAccountFacetText();
  const [openName, setOpenName] = useState<AccountFacetName | null>(null);
  const valuesId = useId();
  const open = criteria.find((criterion) => criterion.name === openName);
  const nameText = (name: AccountFacetName) => t(`accountPicker.criteria.${name}`);

  const values = (open?.values ?? [])
    .map((value) => ({ value, label: valueText(open!.name, value) }))
    // An institution whose name has not arrived is not a choice yet, but one in use has to come off.
    .flatMap(({ value, label }) =>
      label !== null || open!.inUse.includes(value)
        ? [{ value, label: label ?? nameText(open!.name) }]
        : [],
    )
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));

  return (
    <div className="border-b border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-gray-700 dark:bg-gray-700/30">
      <div role="group" aria-label={t('accountPicker.filter')} className="flex flex-wrap gap-1.5">
        {criteria.map(({ name, inUse }) => {
          const on = inUse.length > 0;
          const value =
            inUse.length === 1 ? (valueText(name, inUse[0]) ?? '1') : String(inUse.length);
          return (
            <button
              key={name}
              type="button"
              aria-expanded={openName === name}
              aria-controls={openName === name ? valuesId : undefined}
              onClick={() => setOpenName((was) => (was === name ? null : name))}
              className={cn(
                'inline-flex min-h-8 max-w-full items-center gap-1 rounded-md border px-2 py-1 text-left text-xs font-medium',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                on
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-300'
                  : `border-gray-300 bg-white text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 ${HOVER_ROW_ON_CARD}`,
              )}
            >
              <span className="min-w-0 truncate">
                {on ? t('accountPicker.inUse', { name: nameText(name), value }) : nameText(name)}
              </span>
              <ChevronDownIcon
                className={cn('h-3.5 w-3.5 shrink-0', openName === name && 'rotate-180')}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>
      {open && (
        <div
          id={valuesId}
          role="group"
          aria-label={nameText(open.name)}
          className="grid grid-cols-2 gap-x-3 pt-2"
        >
          {values.map(({ value, label }) => (
            <label
              key={value}
              className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 text-sm text-gray-900 dark:text-gray-100"
            >
              <input
                type="checkbox"
                checked={open.inUse.includes(value)}
                onChange={() => onChange(withCriterion(facets, open.name, value))}
                className="h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 focus-visible:ring-blue-500 focus-visible:ring-offset-0 dark:border-gray-500 dark:bg-gray-700 dark:focus-visible:ring-blue-400"
              />
              <span className="min-w-0 truncate" title={label}>
                {label}
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
