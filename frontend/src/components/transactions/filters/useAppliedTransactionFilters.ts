'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { AppliedFilter } from '@/components/filters/FilterBar';
import type { TransactionFilters } from '@/hooks/useTransactionFilters';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { formatAccountType } from '@/lib/account-utils';
import type { TransactionFilterName } from '@/lib/applied-transaction-filters';
import { buildCategoryLabelMap } from '@/lib/categoryUtils';
import { formatNameList } from '@/lib/helpers/format-name-list';
import { SANKEY_NODE_LABEL_KEYS, sankeyFlowAccountId } from '@/lib/sankey-flow-filter';
import { TIME_PERIOD_OPTIONS } from '@/lib/time-periods';
import type { Account, AccountType } from '@/types/account';
import type { Category } from '@/types/category';
import type { Institution } from '@/types/institution';
import type { TransactionStatus } from '@/types/transaction';

/** The catalog's name for each stored status. */
export const STATUS_LABEL_KEYS: Record<TransactionStatus, string> = {
  UNRECONCILED: 'filter.statusLabels.unreconciled',
  CLEARED: 'filter.statusLabels.cleared',
  RECONCILED: 'filter.statusLabels.reconciled',
  VOID: 'filter.statusLabels.void',
};

interface AppliedFiltersInput {
  filters: TransactionFilters;
  accounts: Account[];
  categories: Category[];
  institutions: Institution[];
  /** The calendar shows one month of its own, so the date range is not in force. */
  calendarView: boolean;
}

/** An amount as typed: two decimals, or its own when it carries more (a coin's). */
function amountDecimals(value: string): number {
  return Math.min(8, Math.max(2, (value.split('.')[1] ?? '').length));
}

/**
 * The filters in force in words, one entry each: what a chip, a section of the
 * panel and the "nothing matches" message all say about them.
 */
export function useAppliedTransactionFilters({
  filters,
  accounts,
  categories,
  institutions,
  calendarView,
}: AppliedFiltersInput): AppliedFilter[] {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const tr = useTranslations('reports');
  const tb = useTranslations('budgets');
  const locale = useLocale();
  const { formatDate } = useDateFormat();
  const { formatNumber } = useNumberFormat();
  const {
    filterState: state,
    activeFilterNames,
    accountFacets,
    selectedAccounts,
    selectedCategories,
    selectedPayees,
    selectedTags,
    payeeFilterOptions,
    categoryLabelMap,
    removeFilter,
  } = filters;

  return useMemo(() => {
    /** "Visa Rewards +1"; how many there are while their names are not loaded. */
    const brief = (names: string[], total = names.length): string => {
      if (names.length === 0) return tc('multiSelect.selectedCount', { count: total });
      return total > 1 ? tc('filters.andMore', { first: names[0], count: total - 1 }) : names[0];
    };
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
            : buildCategoryLabelMap(categories).get(categoryId);
        return name ? t('filter.budgetFloat.row', { name }) : t('filter.budgetFloat.oneRow');
      }
      if (!state.sankeyFlow) return '';
      // The report's own words: the report, and the node it was opened on. An
      // account not loaded yet (or gone) leaves the report's name alone.
      const { node } = state.sankeyFlow;
      const accountId = sankeyFlowAccountId(node);
      const part = accountId
        ? accounts.find((account) => account.id === accountId)?.name
        : tr(`sankey.nodes.${SANKEY_NODE_LABEL_KEYS[node]}`);
      const report = tr('page.names.cash-flow-sankey');
      return part ? t('filter.values.report', { report, part }) : report;
    };

    const accountsValue = (): string => {
      if (state.accountIds.length > 0) {
        return brief(selectedAccounts.map((account) => account.name), state.accountIds.length);
      }
      const parts: string[] = [];
      if (accountFacets.status !== '') {
        parts.push(t(`filter.accountRules.${accountFacets.status}`));
      }
      if (state.institutionIds.length > 0) {
        const names = state.institutionIds
          .map((id) => institutions.find((institution) => institution.id === id)?.name)
          .filter((name): name is string => name !== undefined);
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

    const dateValue = (): string => {
      const { timePeriod, startDate, endDate } = state;
      const period =
        timePeriod === 'custom' ? undefined : TIME_PERIOD_OPTIONS.find((o) => o.value === timePeriod && o.value !== '');
      if (period) return t(period.labelKey);
      if (startDate && endDate) {
        return startDate === endDate
          ? formatDate(startDate)
          : t('filter.values.dateRange', { from: formatDate(startDate), to: formatDate(endDate) });
      }
      return startDate
        ? t('filter.values.dateFrom', { date: formatDate(startDate) })
        : t('filter.values.dateUntil', { date: formatDate(endDate) });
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
      const names = selectedPayees.map((payee) => payee.name);
      if (!state.payeeExclude) return brief(names, state.payeeIds.length);
      const hidden = new Set(state.payeeIds);
      if (payeeFilterOptions.length > 0 && payeeFilterOptions.every((o) => hidden.has(o.value))) {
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
      date: dateValue,
      amount: amountValue,
      category: () =>
        brief(
          selectedCategories.map((category) => categoryLabelMap.get(category.id) ?? category.name),
          state.categoryIds.length,
        ),
      payee: payeeValue,
      tags: () => brief(selectedTags.map((tag) => tag.name), state.tagIds.length),
      tagKey: tagKeyValue,
      status: () => brief(state.statuses.map((status) => t(STATUS_LABEL_KEYS[status]))),
      attachments: () =>
        t(state.hasAttachments === 'yes' ? 'filter.chips.hasAttachments' : 'filter.chips.noAttachments'),
      currency: () => brief(state.originalCurrencyCodes),
    };

    return activeFilterNames
      .filter((name) => !(calendarView && name === 'date'))
      .map((name) => ({
        name,
        label: t(`filter.names.${name}`),
        value: valueOf[name](),
        editable: name !== 'report',
        onRemove: () => removeFilter(name),
      }));
  }, [
    state,
    activeFilterNames,
    accountFacets,
    selectedAccounts,
    selectedCategories,
    selectedPayees,
    selectedTags,
    payeeFilterOptions,
    categoryLabelMap,
    removeFilter,
    accounts,
    categories,
    institutions,
    calendarView,
    locale,
    formatDate,
    formatNumber,
    t,
    tc,
    tr,
    tb,
  ]);
}
