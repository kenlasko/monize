'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/20/solid';
import {
  AccountStatusSegments,
  AccountTaxSegments,
} from '@/components/accounts/shared/AccountFacetSegments';
import { InstitutionLogo } from '@/components/institutions/InstitutionLogo';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { OptionPills } from '@/components/ui/OptionPills';
import type { AccountFacetName, AccountFacets } from '@/lib/account-scope';
import { cn } from '@/lib/utils';
import { withCriterion, type AccountCriterion } from './account-criteria';
import { useAccountFacetText } from './useAccountFacetText';

/** The one pill for the institutions in use whose names are not known. */
const UNNAMED = 'unnamed';

/**
 * The account picker's criteria: one line of choices, each opening its values
 * under the line, so the accounts they narrow stay in view below. They are the
 * filter panel's: pills for an institution or a type, of which several can be
 * on, and the segmented control for the tax treatment and the status.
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
  const { valueText, unnamedText, institutionOf } = useAccountFacetText();
  const [openName, setOpenName] = useState<AccountFacetName | null>(null);
  const valuesId = useId();
  const open = criteria.find((criterion) => criterion.name === openName);
  const nameText = (name: AccountFacetName) => t(`accountPicker.criteria.${name}`);

  const pills = (criterion: AccountCriterion, name: 'institutionIds' | 'accountTypes') => {
    const named = criterion.values
      .map((value) => ({ value, label: valueText(name, value) }))
      // An institution whose name has not arrived is not a choice yet.
      .flatMap(({ value, label }) => {
        if (label === null) return [];
        const institution = name === 'institutionIds' ? institutionOf(value) : undefined;
        const icon = institution && <InstitutionLogo institution={institution} size={16} />;
        return [{ value, label, icon }];
      })
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
    // One in use has to come off all the same. Nothing tells two of them apart,
    // so they come off together.
    const unnamed = criterion.inUse.filter((value) => valueText(name, value) === null);
    return (
      <OptionPills
        options={
          unnamed.length > 0
            ? [...named, { value: UNNAMED, label: unnamedText(unnamed.length) }]
            : named
        }
        isOn={(value) => value === UNNAMED || criterion.inUse.includes(value)}
        onToggle={(value) =>
          onChange(
            value === UNNAMED
              ? { ...facets, [name]: criterion.inUse.filter((one) => !unnamed.includes(one)) }
              : withCriterion(facets, name, value),
          )
        }
      />
    );
  };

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
                // Together they fill the line, and so does what wraps below it.
                'inline-flex min-h-8 max-w-full grow items-center justify-between gap-1 rounded-md border px-2 py-1 text-left text-xs font-medium',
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
        <div id={valuesId} className="pt-2">
          {open.name === 'taxAdvantaged' ? (
            <AccountTaxSegments
              value={facets.taxAdvantaged}
              onChange={(taxAdvantaged) => onChange({ ...facets, taxAdvantaged })}
              countOf={open.countOf}
              wrap
            />
          ) : open.name === 'status' ? (
            <AccountStatusSegments
              value={facets.status}
              onChange={(status) => onChange({ ...facets, status })}
              countOf={open.countOf}
              wrap
            />
          ) : (
            <div role="group" aria-label={nameText(open.name)}>
              {open.values.length > 0 ? (
                pills(open, open.name)
              ) : (
                // Only an institution can be missing; every account has a type.
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  {t('accountPicker.noInstitutions')}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
