'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { CheckIcon } from '@heroicons/react/20/solid';
import type { AccountFilterSource } from '@/components/filters/account-filter-source';
import { InstitutionLogo } from '@/components/institutions/InstitutionLogo';
import { MultiSelectList } from '@/components/ui/MultiSelectList';
import { OptionPills } from '@/components/ui/OptionPills';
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

/** The one pill for the institutions that are set and have no name to show. */
const UNNAMED = 'unnamed';

const TAX_CHOICES: ReadonlyArray<{ value: TriState; labelKey: string }> = [
  { value: '', labelKey: 'filter.accountRules.taxAny' },
  { value: 'yes', labelKey: 'filter.accountRules.taxAdvantaged' },
  { value: 'no', labelKey: 'filter.accountRules.taxable' },
];

const SEGMENTS = `${SEGMENTED_GROUP_CLASS} w-full`;
const segment = (on: boolean) => `${segmentClass(on)} min-h-9 flex-1 px-1.5! focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`;

/** One of the choices that narrow the accounts, under its own name. */
function Criterion({ label, children }: { label: string; children: (labelId: string) => ReactNode }) {
  const labelId = useId();
  return (
    <div>
      <p id={labelId} className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-300">
        {label}
      </p>
      {children(labelId)}
    </div>
  );
}

/** A criterion an account can meet in several ways, each a pill that is on or off. */
function PillCriterion({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: string; label: string; icon?: ReactNode }>;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <Criterion label={label}>
      {(labelId) => (
        <div role="group" aria-labelledby={labelId}>
          <OptionPills
            options={options}
            isOn={(option) => value.includes(option)}
            onToggle={(option) =>
              onChange(value.includes(option) ? value.filter((v) => v !== option) : [...value, option])
            }
          />
        </div>
      )}
    </Criterion>
  );
}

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
  institutions: ReadonlyArray<Pick<Institution, 'id' | 'name' | 'hasLogo'>> | null | undefined;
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
  const taxCount = (tax: TriState) =>
    without('taxAdvantaged').filter((a) => tax === '' || (a.isTaxAdvantaged === true) === (tax === 'yes')).length;

  // Only choices some account has, so none of them is a dead end; one already
  // set stays listed so it can be taken off.
  const used = new Set(accounts.map((account) => account.institutionId));
  const known = new Set(institutions?.map((institution) => institution.id));
  // Set and since deleted, or their names could not be read: nothing tells two
  // of them apart, so they come off together.
  const unnamed = state.institutionIds.filter((id) => !known.has(id));
  const institutionOptions = [
    ...(institutions ?? [])
      .filter((i) => used.has(i.id) || state.institutionIds.includes(i.id))
      .map((i) => ({ value: i.id, label: i.name, icon: <InstitutionLogo institution={i} size={16} /> }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })),
    ...(unnamed.length > 0
      ? [{ value: UNNAMED, label: institutions ? t('deleted.unknown') : tc('multiSelect.selectedCount', { count: unnamed.length }) }]
      : []),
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

      {institutionOptions.length > 0 && (
        <PillCriterion
          label={t('filter.accountRules.institution')}
          options={institutionOptions}
          value={unnamed.length > 0 ? [...state.institutionIds, UNNAMED] : state.institutionIds}
          onChange={(chosen) =>
            patchFilters({
              institutionIds: chosen.filter(
                (id) => id !== UNNAMED && (known.has(id) || chosen.includes(UNNAMED)),
              ),
            })
          }
        />
      )}
      {typeOptions.length > 1 && (
        <PillCriterion
          label={t('filter.accountRules.type')}
          options={typeOptions}
          value={state.accountTypes}
          onChange={(accountTypes) => patchFilters({ accountTypes })}
        />
      )}
      {hasTaxChoice && (
        <Criterion label={t('filter.accountRules.tax')}>
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className={SEGMENTS}>
              {TAX_CHOICES.map(({ value, labelKey }) => (
                <button
                  key={value || 'any'}
                  type="button"
                  aria-pressed={state.taxAdvantaged === value}
                  onClick={() => patchFilters({ taxAdvantaged: value })}
                  // As wide as its words ask: in equal thirds the long one breaks over three lines.
                  className={`${segment(state.taxAdvantaged === value)} flex-auto!`}
                >
                  {t('filter.accountRules.withCount', {
                    label: t(labelKey),
                    count: formatNumber(taxCount(value), 0),
                  })}
                </button>
              ))}
            </div>
          )}
        </Criterion>
      )}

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
