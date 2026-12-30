'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CheckIcon } from '@heroicons/react/20/solid';
import type { AccountFilterSource } from '@/components/filters/account-filter-source';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { MultiSelectList } from '@/components/ui/MultiSelectList';
import { Select } from '@/components/ui/Select';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import {
  accountMatchesFacets,
  hasAccountFacets,
  type AccountFacetName,
  type AccountStatusFilter,
} from '@/lib/account-scope';
import { formatAccountType } from '@/lib/account-utils';
import type { TriState } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';
import type { Institution } from '@/types/institution';

const STATUS_CHOICES: ReadonlyArray<{ value: AccountStatusFilter; labelKey: string }> = [
  { value: '', labelKey: 'filter.accounts.allCount' },
  { value: 'active', labelKey: 'filter.accounts.activeCount' },
  { value: 'closed', labelKey: 'filter.accounts.closedCount' },
];

const SEGMENTS = `${SEGMENTED_GROUP_CLASS} w-full`;
const segment = (on: boolean) => `${segmentClass(on)} min-h-9 flex-1 px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`;

/**
 * Which accounts the list covers. The four choices narrow the accounts on
 * offer. With one of them set, the reader says what that means: every account
 * that matches, one opened later included, or only the accounts they tick.
 */
export function AccountFilterFields({
  filters,
  accounts,
  institutions,
}: {
  filters: AccountFilterSource;
  /** The accounts the page can show, an investment pair as one. */
  accounts: Account[];
  /** `undefined` while there is nothing to say of them, `null` when they could not be read. */
  institutions: ReadonlyArray<Pick<Institution, 'id' | 'name'>> | null | undefined;
}) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const ti = useTranslations('institutions');
  const { formatNumber } = useNumberFormat();
  const {
    filterState: state,
    accountFacets: facets,
    filteredAccounts,
    accountFilterOptions,
    filterAccountStatus,
    setFilterAccountStatus,
    patchFilters,
  } = filters;
  const ticked = state.accountIds;
  // Unticking the last account is on the way to ticking another, so the ticks
  // stay on screen until the reader leaves them or the section.
  const [ticking, setTicking] = useState(false);
  const picking = ticked.length > 0 || ticking;

  const without = (except: AccountFacetName) =>
    accounts.filter((account) => accountMatchesFacets(account, facets, except));
  const statusCount = (status: AccountStatusFilter) =>
    without('status').filter((a) => status === '' || a.isClosed === (status === 'closed')).length;

  // Only choices some account has, so none of them is a dead end; one already
  // set stays listed so it can be taken off.
  const used = new Set(accounts.map((account) => account.institutionId));
  const known = new Set(institutions?.map((institution) => institution.id));
  const institutionOptions = [
    ...(institutions ?? [])
      .filter((i) => used.has(i.id) || state.institutionIds.includes(i.id))
      .map((i) => ({ value: i.id, label: i.name }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })),
    // One set and since deleted, or whose name could not be read.
    ...state.institutionIds
      .filter((id) => !known.has(id))
      .map((id) => ({
        value: id,
        label: institutions ? t('deleted.unknown') : tc('accountPicker.criteria.institutionIds'),
      })),
  ];
  const typeOptions = [...new Set([...accounts.map((a) => a.accountType as string), ...state.accountTypes])]
    .map((type) => ({ value: type, label: formatAccountType(type as Account['accountType'], tc) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const hasTaxChoice = state.taxAdvantaged !== '' || accounts.some((a) => a.isTaxAdvantaged);

  const narrowed = hasAccountFacets(facets);
  const shown = new Set(filteredAccounts.map((account) => account.id));
  const outside = ticked.filter((id) => !shown.has(id));

  return (
    <div className="space-y-3">
      <div role="group" aria-label={t('filter.accountRules.status')} className={SEGMENTS}>
        {STATUS_CHOICES.map(({ value, labelKey }) => (
          <button
            key={value || 'all'}
            type="button"
            aria-pressed={filterAccountStatus === value}
            onClick={() => setFilterAccountStatus(value)}
            className={segment(filterAccountStatus === value)}
          >
            {t(labelKey, { count: formatNumber(statusCount(value), 0) })}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        {institutionOptions.length > 0 && (
          <MultiSelect
            label={t('filter.accountRules.institution')}
            ariaLabel={t('filter.accountRules.institution')}
            options={institutionOptions}
            value={state.institutionIds}
            onChange={(institutionIds) => patchFilters({ institutionIds })}
            placeholder={t('filter.accountRules.anyInstitution')}
            menuFitsOptions
          />
        )}
        {typeOptions.length > 1 && (
          <MultiSelect
            label={t('filter.accountRules.type')}
            ariaLabel={t('filter.accountRules.type')}
            options={typeOptions}
            value={state.accountTypes}
            onChange={(accountTypes) => patchFilters({ accountTypes })}
            placeholder={t('filter.accountRules.anyType')}
            menuFitsOptions
          />
        )}
        {hasTaxChoice && (
          <Select
            label={t('filter.accountRules.tax')}
            value={state.taxAdvantaged}
            onChange={(e) => patchFilters({ taxAdvantaged: e.target.value as TriState })}
            options={[
              { value: '', label: t('filter.accountRules.taxAny') },
              { value: 'yes', label: t('filter.accountRules.taxAdvantaged') },
              { value: 'no', label: t('filter.accountRules.taxable') },
            ]}
          />
        )}
      </div>

      {institutions === null && (
        <p role="alert" className="text-xs text-gray-600 dark:text-gray-300">
          {ti('page.toasts.loadFailed')}
        </p>
      )}

      {narrowed && (
        <div>
          <div role="group" aria-label={t('filter.accountRules.mode')} className={SEGMENTS}>
            <button
              type="button"
              aria-pressed={!picking}
              onClick={() => {
                setTicking(false);
                if (ticked.length > 0) patchFilters({ accountIds: [] });
              }}
              className={segment(!picking)}
            >
              {t('filter.accountRules.everyMatch')}
            </button>
            <button
              type="button"
              aria-pressed={picking}
              onClick={() => {
                if (picking) return;
                setTicking(true);
                patchFilters({ accountIds: filteredAccounts.map((account) => account.id) });
              }}
              className={segment(picking)}
            >
              {t('filter.accountRules.ticked')}
            </button>
          </div>
          <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">
            {!picking
              ? t('filter.accountRules.everyMatchHint')
              : ticked.length > 0
                ? t('filter.accountRules.tickedHint')
                : t('filter.accountRules.nothingTicked')}
          </p>
        </div>
      )}

      {outside.length > 0 && (
        <p className="flex items-baseline justify-between gap-2 text-xs text-gray-600 dark:text-gray-300">
          {t('filter.accountRules.outside', { count: outside.length })}
          <button
            type="button"
            onClick={() => patchFilters({ accountIds: ticked.filter((id) => shown.has(id)) })}
            className="shrink-0 rounded font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300"
          >
            {t('filter.accountRules.untickOutside')}
          </button>
        </p>
      )}

      {narrowed && !picking ? (
        <div>
          <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {t('filter.accountRules.included', { count: filteredAccounts.length })}
          </p>
          <ul className="mt-1 max-h-[min(26rem,50dvh)] overflow-y-auto overscroll-contain">
            {accountFilterOptions.map((option) => (
              <li key={option.value} className="flex min-h-9 items-center gap-2 text-sm text-gray-900 dark:text-gray-100">
                <CheckIcon className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                {option.icon != null && <span aria-hidden="true" className="flex shrink-0">{option.icon}</span>}
                <span className="min-w-0 truncate">{option.label}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <MultiSelectList
          variant="panel"
          options={accountFilterOptions}
          value={ticked}
          onChange={(accountIds) => {
            if (narrowed) setTicking(true);
            patchFilters({ accountIds });
          }}
          searchLabel={t('filter.find.accounts')}
          ariaLabel={t('filter.names.accounts')}
          autoFocusSearch
        />
      )}
    </div>
  );
}
