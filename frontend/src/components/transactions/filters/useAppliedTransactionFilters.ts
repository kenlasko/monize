'use client';

import { useCallback, useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { AppliedFilter } from '@/components/filters/FilterBar';
import { useFilterText, type FilterText } from '@/components/filters/useFilterText';
import { useCategoryFilterLabels } from '@/hooks/useCategoryFilterLabels';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { TransactionFilters } from '@/hooks/useTransactionFilters';
import type { AccountStatusFilter } from '@/lib/account-scope';
import { formatAccountType } from '@/lib/account-utils';
import { appliedFilterNames, type TransactionFilterName } from '@/lib/applied-transaction-filters';
import { buildCategoryLabelMap, isSpecialCategoryFilterId } from '@/lib/categoryUtils';
import { formatNameList } from '@/lib/helpers/format-name-list';
import { SANKEY_NODE_LABEL_KEYS, sankeyFlowAccountId } from '@/lib/sankey-flow-filter';
import { matchesNone, type TransactionFilterState } from '@/lib/transaction-filters';
import type { Account, AccountType } from '@/types/account';
import type { Category } from '@/types/category';
import type { Institution } from '@/types/institution';
import type { Payee } from '@/types/payee';
import type { Tag } from '@/types/tag';
import type { TransactionStatus } from '@/types/transaction';

/** The catalog's name for each stored status. */
export const STATUS_LABEL_KEYS: Record<TransactionStatus, string> = {
  UNRECONCILED: 'filter.statusLabels.unreconciled',
  CLEARED: 'filter.statusLabels.cleared',
  RECONCILED: 'filter.statusLabels.reconciled',
  VOID: 'filter.statusLabels.void',
};

interface TransactionFilterTextInput {
  accounts: Account[];
  categories: Category[];
  payees: Payee[];
  tags: Tag[];
  institutions: Institution[];
}

/** Any set of the page's filters in words, one entry each: the ones on, or saved ones. */
export type DescribeTransactionFilters = (
  state: TransactionFilterState,
  accountStatus: AccountStatusFilter,
) => FilterText[];

/** An amount as typed: two decimals, or its own when it carries more (a coin's). */
function amountDecimals(value: string): number {
  return Math.min(8, Math.max(2, (value.split('.')[1] ?? '').length));
}

/** The wording of the page's filters, from the records they name. */
export function useTransactionFilterText({
  accounts,
  categories,
  payees,
  tags,
  institutions,
}: TransactionFilterTextInput): DescribeTransactionFilters {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const tr = useTranslations('reports');
  const tb = useTranslations('budgets');
  const locale = useLocale();
  const text = useFilterText();
  const { formatNumber } = useNumberFormat();
  const categoryTypeLabels = useCategoryFilterLabels();
  // An "all except" list may name hundreds of payees out of thousands: lookup
  // tables, not a scan per id.
  const named = useMemo(() => {
    const byId = (records: ReadonlyArray<{ id: string; name: string }>) =>
      new Map(records.map((record) => [record.id, record.name]));
    return {
      accounts: byId(accounts),
      payees: byId(payees),
      tags: byId(tags),
      institutions: byId(institutions),
      categories: buildCategoryLabelMap(categories),
    };
  }, [accounts, payees, tags, institutions, categories]);

  return useCallback((state, accountStatus) => {
    const { brief } = text;
    /** The names of the ids that still have one. */
    const namesIn = (names: ReadonlyMap<string, string>, ids: readonly string[]) =>
      ids.map((id) => names.get(id)).filter((name): name is string => name !== undefined);
    const either = (names: string[]) => formatNameList(locale, names, 'disjunction');

    const reportValue = (): string => {
      if (state.reportSide) {
        return t('filter.values.report', {
          report: tr('page.names.income-vs-expenses'),
          part: tr(state.reportSide === 'income' ? 'incomeVsExpenses.colIncome' : 'incomeVsExpenses.colExpenses'),
        });
      }
      if (state.budgetFloat) {
        // Which row of Where the Float Went the register was opened on, or the
        // whole float. A row whose name is not known yet still says it is one
        // row, never the whole float.
        const { categoryId } = state.budgetFloat;
        if (!categoryId) return t('filter.budgetFloat.all');
        const name =
          categoryId === 'uncategorized'
            ? tb('floatBreakdown.uncategorized')
            : named.categories.get(categoryId);
        return name ? t('filter.budgetFloat.row', { name }) : t('filter.budgetFloat.oneRow');
      }
      if (!state.sankeyFlow) return '';
      // The report's own words: the report, and the node it was opened on. An
      // account not loaded yet (or gone) leaves the report's name alone.
      const { node } = state.sankeyFlow;
      const accountId = sankeyFlowAccountId(node);
      const part = accountId
        ? named.accounts.get(accountId)
        : tr(`sankey.nodes.${SANKEY_NODE_LABEL_KEYS[node]}`);
      const report = tr('page.names.cash-flow-sankey');
      return part ? t('filter.values.report', { report, part }) : report;
    };

    const accountsValue = (): string => {
      if (matchesNone(state)) return tc('accountPicker.noAccounts');
      if (state.accountIds.length > 0) {
        return brief(namesIn(named.accounts, state.accountIds), state.accountIds.length);
      }
      const parts: string[] = [];
      if (accountStatus !== '') {
        parts.push(t(`filter.accountRules.${accountStatus}`));
      }
      if (state.institutionIds.length > 0) {
        const names = namesIn(named.institutions, state.institutionIds);
        parts.push(names.length > 0 ? either(names) : brief([], state.institutionIds.length));
      }
      if (state.accountTypes.length > 0) {
        parts.push(either(state.accountTypes.map((type) => formatAccountType(type as AccountType, tc))));
      }
      if (state.taxAdvantaged !== '') {
        parts.push(t(`filter.accountRules.${state.taxAdvantaged === 'yes' ? 'taxAdvantaged' : 'taxable'}`));
      }
      return parts.join(', ');
    };

    const amountValue = (): string => {
      const { amountFrom, amountTo, amountDirection } = state;
      const amount = (value: string) => formatNumber(Number(value), amountDecimals(value));
      const range =
        amountFrom && amountTo
          ? t('filter.values.amountBetween', { from: amount(amountFrom), to: amount(amountTo) })
          : amountFrom
            ? t('filter.values.amountAtLeast', { amount: amount(amountFrom) })
            : amountTo
              ? t('filter.values.amountAtMost', { amount: amount(amountTo) })
              : '';
      if (amountDirection !== 'in' && amountDirection !== 'out') return range;
      const direction = t(`filter.amount.${amountDirection}`);
      return range ? t('filter.values.amountDirection', { direction, range }) : direction;
    };

    const payeeValue = (): string => {
      const names = namesIn(named.payees, state.payeeIds);
      if (!state.payeeExclude) return brief(names, state.payeeIds.length);
      const hidden = new Set(state.payeeIds);
      if (payees.length > 0 && payees.every((payee) => hidden.has(payee.id))) {
        return t('filter.onlyNoPayee');
      }
      return hidden.size === 1 && names.length === 1
        ? t('filter.chips.notPayee', { name: names[0] })
        : t('filter.allPayeesExcept', { count: hidden.size });
    };

    const tagKeyValue = (): string => {
      const condition = t(`filter.tagKeyOps.${state.tagKeyOp}`);
      const key = state.tagKey;
      return state.tagKeyOp === 'contains' || state.tagKeyOp === 'notContains'
        ? t('filter.values.tagKeyTerm', { key, condition, value: state.tagKeyValue })
        : t('filter.values.tagKey', { key, condition });
    };

    const valueOf: Record<TransactionFilterName, () => string> = {
      report: reportValue,
      accounts: accountsValue,
      date: () => text.date(state),
      amount: amountValue,
      category: () =>
        brief(
          state.categoryIds
            .map((id) => (isSpecialCategoryFilterId(id) ? categoryTypeLabels[id] : named.categories.get(id)))
            .filter((name): name is string => name !== undefined),
          state.categoryIds.length,
        ),
      payee: payeeValue,
      tags: () => brief(namesIn(named.tags, state.tagIds), state.tagIds.length),
      tagKey: tagKeyValue,
      status: () => brief(state.statuses.map((status) => t(STATUS_LABEL_KEYS[status]))),
      attachments: () =>
        t(state.hasAttachments === 'yes' ? 'filter.chips.hasAttachments' : 'filter.chips.noAttachments'),
      currency: () => brief(state.originalCurrencyCodes),
    };

    return appliedFilterNames(state, accountStatus).map((name) => ({
      name,
      label: t(`filter.names.${name}`),
      value: valueOf[name](),
    }));
  }, [named, payees, categoryTypeLabels, locale, text, formatNumber, t, tc, tr, tb]);
}

/**
 * The filters in force in words, one entry each: what a chip, a section of the
 * panel and the "nothing matches" message all say about them.
 */
export function useAppliedTransactionFilters({
  filters,
  describe,
  calendarView,
}: {
  filters: TransactionFilters;
  describe: DescribeTransactionFilters;
  /** The calendar shows one month of its own, so the date range is not in force. */
  calendarView: boolean;
}): AppliedFilter[] {
  const { filterState, filterAccountStatus, removeFilter } = filters;
  return useMemo(
    () =>
      describe(filterState, filterAccountStatus)
        .filter(({ name }) => !(calendarView && name === 'date'))
        .map((filter) => ({
          ...filter,
          editable: filter.name !== 'report',
          onRemove: () => removeFilter(filter.name as TransactionFilterName),
        })),
    [describe, filterState, filterAccountStatus, calendarView, removeFilter],
  );
}
