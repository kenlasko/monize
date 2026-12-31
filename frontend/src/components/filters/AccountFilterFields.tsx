'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { CheckIcon } from '@heroicons/react/20/solid';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import {
  ACCOUNT_SEGMENTS_CLASS,
  accountSegmentClass,
  AccountStatusSegments,
  AccountTaxSegments,
} from '@/components/accounts/shared/AccountFacetSegments';
import type { AccountFilterSource } from '@/components/filters/account-filter-source';
import { InstitutionLogo } from '@/components/institutions/InstitutionLogo';
import { useFilterText } from '@/components/filters/useFilterText';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { MultiSelectList } from '@/components/ui/MultiSelectList';
import { OptionPills } from '@/components/ui/OptionPills';
import {
  accountMatchesFacets,
  hasAccountFacets,
  type AccountFacetName,
  type AccountStatusFilter,
} from '@/lib/account-scope';
import { formatAccountType } from '@/lib/account-utils';
import { isTouchDevice } from '@/lib/touch-device';
import type { TriState } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';
import type { Institution } from '@/types/institution';

/** The one pill for the institutions that are set and have no name to show. */
const UNNAMED = 'unnamed';

/**
 * One of the choices that narrow the accounts: a row naming it and what it is
 * set to, folded until it is pressed, so a long list of institutions does not
 * push the accounts away. Several can be open at once.
 */
function Criterion({
  label,
  value,
  children,
}: {
  label: string;
  /** What it is set to; "Any" without one. */
  value?: string;
  children: (labelId: string) => ReactNode;
}) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const contentId = useId();
  return (
    <div>
      <h4>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? contentId : undefined}
          onClick={() => setOpen((was) => !was)}
          className={`flex min-h-11 w-full items-center gap-3 rounded-md text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:min-h-9 ${HOVER_ROW_ON_CARD}`}
        >
          <span id={labelId} className="shrink-0 font-medium text-gray-700 dark:text-gray-300">
            {label}
          </span>{' '}
          <span
            className={`min-w-0 flex-1 truncate text-right ${
              value ? 'text-blue-700 dark:text-blue-300' : 'text-gray-500 dark:text-gray-400'
            }`}
          >
            {value ?? t('filters.any')}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 text-gray-500 transition-transform motion-reduce:transition-none dark:text-gray-400 ${open ? 'rotate-180' : ''}`}
          />
        </button>
      </h4>
      {open && (
        <div id={contentId} className="pt-1 pb-2">
          {children(labelId)}
        </div>
      )}
    </div>
  );
}

/** A criterion an account can meet in several ways, each a pill that is on or off. */
function PillCriterion({
  label,
  options,
  value,
  count,
  onChange,
}: {
  label: string;
  /** `unread` marks a pill whose label is no name, only how many it stands for. */
  options: ReadonlyArray<{ value: string; label: string; icon?: ReactNode; unread?: boolean }>;
  value: string[];
  /** How many are set, where one pill can stand for several. */
  count: number;
  onChange: (value: string[]) => void;
}) {
  const { brief } = useFilterText();
  const names = options
    .filter((option) => value.includes(option.value) && !option.unread)
    .map((option) => option.label);
  return (
    <Criterion label={label} value={count > 0 ? brief(names, count) : undefined}>
      {(labelId) => (
        <div role="group" aria-labelledby={labelId}>
          <OptionPills
            options={options}
            isOn={(option) => value.includes(option)}
            onToggle={(option) =>
              onChange(
                value.includes(option) ? value.filter((v) => v !== option) : [...value, option],
              )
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
  const narrowed = hasAccountFacets(facets);
  const picking = ticked.length > 0;
  // Unticking the last account of a narrowed list is on the way to ticking
  // another: none of them at all would be every match, so the last choice
  // stands, and says so, until one is ticked. As in the account pickers.
  const [untickedFrom, setUntickedFrom] = useState<string | null>(null);
  const showsNone = narrowed && picking && untickedFrom === ticked.join();
  // Any other way the accounts change ends it, or the same choice made again
  // from the search box would stand here unticked.
  if (untickedFrom !== null && !showsNone) setUntickedFrom(null);

  // The keyboard goes to the search box as the section opens, and only then:
  // the list comes and goes with the choices above it, which keep the focus.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isTouchDevice()) return;
    rootRef.current
      ?.querySelector<HTMLElement>('input[type="text"]')
      ?.focus({ preventScroll: true });
  }, []);

  const without = (except: AccountFacetName) =>
    accounts.filter((account) => accountMatchesFacets(account, facets, except));
  const statusCount = (status: AccountStatusFilter) =>
    without('status').filter((a) => status === '' || a.isClosed === (status === 'closed')).length;
  const taxCount = (tax: TriState) =>
    without('taxAdvantaged').filter(
      (a) => tax === '' || (a.isTaxAdvantaged === true) === (tax === 'yes'),
    ).length;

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
      .map((i) => ({
        value: i.id,
        label: i.name,
        icon: <InstitutionLogo institution={i} size={16} />,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })),
    ...(unnamed.length > 0
      ? [
          institutions
            ? { value: UNNAMED, label: t('deleted.unknown') }
            : {
                value: UNNAMED,
                label: tc('multiSelect.selectedCount', { count: unnamed.length }),
                unread: true,
              },
        ]
      : []),
  ];
  const typeOptions = [
    ...new Set([...accounts.map((a) => a.accountType as string), ...state.accountTypes]),
  ]
    .map((type) => ({ value: type, label: formatAccountType(type as Account['accountType'], tc) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const hasTaxChoice = state.taxAdvantaged !== '' || accounts.some((a) => a.isTaxAdvantaged);

  const shown = new Set(filteredAccounts.map((account) => account.id));
  const outside = ticked.filter((id) => !shown.has(id));
  const changeTicks = (accountIds: string[]) => {
    setUntickedFrom(null);
    patchFilters({ accountIds });
  };
  const tickEveryMatch = () => changeTicks(filteredAccounts.map((account) => account.id));

  return (
    <div ref={rootRef} className="space-y-3">
      <AccountStatusSegments
        value={filterAccountStatus}
        onChange={setFilterAccountStatus}
        countOf={statusCount}
      />

      <div>
        {institutionOptions.length > 0 && (
          <PillCriterion
            label={t('filter.accountRules.institution')}
            options={institutionOptions}
            value={unnamed.length > 0 ? [...state.institutionIds, UNNAMED] : state.institutionIds}
            count={state.institutionIds.length}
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
            count={state.accountTypes.length}
            onChange={(accountTypes) => patchFilters({ accountTypes })}
          />
        )}
        {hasTaxChoice && (
          <Criterion
            label={t('filter.accountRules.tax')}
            value={
              state.taxAdvantaged === ''
                ? undefined
                : t(
                    `filter.accountRules.${state.taxAdvantaged === 'yes' ? 'taxAdvantaged' : 'taxable'}`,
                  )
            }
          >
            {(labelId) => (
              <AccountTaxSegments
                value={state.taxAdvantaged}
                onChange={(taxAdvantaged) => patchFilters({ taxAdvantaged })}
                countOf={taxCount}
                labelledBy={labelId}
              />
            )}
          </Criterion>
        )}
      </div>

      {institutions === null && (
        <p role="alert" className="text-xs text-gray-600 dark:text-gray-300">
          {ti('page.toasts.loadFailed')}
        </p>
      )}

      {narrowed && (
        <div>
          <div
            role="group"
            aria-label={t('filter.accountRules.mode')}
            className={ACCOUNT_SEGMENTS_CLASS}
          >
            <button
              type="button"
              aria-pressed={!picking}
              onClick={() => {
                if (picking) changeTicks([]);
              }}
              className={accountSegmentClass(!picking)}
            >
              {t('filter.accountRules.everyMatch')}
            </button>
            <button
              type="button"
              aria-pressed={picking}
              onClick={() => {
                if (!picking && filteredAccounts.length > 0) tickEveryMatch();
              }}
              className={accountSegmentClass(picking)}
            >
              {t('filter.accountRules.ticked')}
            </button>
          </div>
          <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">
            {!picking
              ? t('filter.accountRules.everyMatchHint')
              : showsNone
                ? tc('accountPicker.noneTicked')
                : t('filter.accountRules.tickedHint')}
          </p>
        </div>
      )}

      {outside.length > 0 && !showsNone && (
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
          <ul className="mt-1 lg:max-h-[min(26rem,50dvh)] lg:overflow-y-auto lg:overscroll-contain">
            {accountFilterOptions.map((option) => (
              <li
                key={option.value}
                className="flex min-h-9 items-center gap-2 text-sm text-gray-900 dark:text-gray-100"
              >
                <CheckIcon
                  className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400"
                  aria-hidden="true"
                />
                {option.icon != null && (
                  <span aria-hidden="true" className="flex shrink-0">
                    {option.icon}
                  </span>
                )}
                <span className="min-w-0 truncate">{option.label}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        // One child of the section, or its own parts would be spaced as such.
        <div>
          <MultiSelectList
            variant="panel"
            options={accountFilterOptions}
            value={showsNone ? [] : ticked}
            onChange={(accountIds) => {
              if (narrowed && accountIds.length === 0) setUntickedFrom(ticked.join());
              else changeTicks(accountIds);
            }}
            // Ticked here, the matches of now are a list; every match is the button above.
            onSelectAll={narrowed ? tickEveryMatch : undefined}
            searchLabel={t('filter.find.accounts')}
            ariaLabel={t('filter.names.accounts')}
          />
        </div>
      )}
    </div>
  );
}
