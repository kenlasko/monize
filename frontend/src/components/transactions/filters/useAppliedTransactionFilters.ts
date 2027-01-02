'use client';

import { useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { AppliedFilter } from '@/components/filters/FilterBar';
import { useAccountFilterText } from '@/components/filters/useAccountFilterText';
import { useFilterText, type FilterText, type FilterValue } from '@/components/filters/useFilterText';
import { useCategoryFilterLabels } from '@/hooks/useCategoryFilterLabels';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { TransactionFilters } from '@/hooks/useTransactionFilters';
import type { AccountStatusFilter } from '@/lib/account-scope';
import { appliedFilterNames, type TransactionFilterName } from '@/lib/applied-transaction-filters';
import { buildCategoryLabelMap, isSpecialCategoryFilterId } from '@/lib/categoryUtils';
import { SANKEY_NODE_LABEL_KEYS, sankeyFlowAccountId } from '@/lib/sankey-flow-filter';
import type { TransactionFilterState } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';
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
  const tr = useTranslations('reports');
  const tb = useTranslations('budgets');
  const text = useFilterText();
  const accountsText = useAccountFilterText({ accounts, institutions });
  const { formatNumber } = useNumberFormat();
  const categoryTypeLabels = useCategoryFilterLabels();
  // An "all except" list may name hundreds of payees out of thousands: lookup
  // tables, not a scan per id.
  const records = useMemo(() => {
    const byId = (records: ReadonlyArray<{ id: string; name: string }>) =>
      new Map(records.map((record) => [record.id, record.name]));
    return {
      accounts: byId(accounts),
      payees: byId(payees),
      tags: byId(tags),
      categories: buildCategoryLabelMap(categories),
    };
  }, [accounts, payees, tags, categories]);

  return useCallback((state, accountStatus) => {
    const { named } = text;
    /** The names of the ids that still have one. */
    const namesIn = (names: ReadonlyMap<string, string>, ids: readonly string[]) =>
      ids.map((id) => names.get(id)).filter((name): name is string => name !== undefined);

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
            : records.categories.get(categoryId);
        return name ? t('filter.budgetFloat.row', { name }) : t('filter.budgetFloat.oneRow');
      }
      if (!state.sankeyFlow) return '';
      // The report's own words: the report, and the node it was opened on. An
      // account not loaded yet (or gone) leaves the report's name alone.
      const { node } = state.sankeyFlow;
      const accountId = sankeyFlowAccountId(node);
      const part = accountId
        ? records.accounts.get(accountId)
        : tr(`sankey.nodes.${SANKEY_NODE_LABEL_KEYS[node]}`);
      const report = tr('page.names.cash-flow-sankey');
      return part ? t('filter.values.report', { report, part }) : report;
    };

    const accountsValue = () => accountsText(state, accountStatus);

    const amountValue = (): string => {
      const { amountFrom, amountTo, amountDirection } = state;
      const amount = (value: string) => formatNumber(Number(value), amountDecimals(value));
      const range =
        amountFrom && amountFrom === amountTo
          ? amount(amountFrom)
          : amountFrom && amountTo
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

    const payeeValue = (): string | FilterValue => {
      const names = namesIn(records.payees, state.payeeIds);
      if (!state.payeeExclude) return named(names, state.payeeIds.length);
      const hidden = new Set(state.payeeIds);
      if (payees.length > 0 && payees.every((payee) => hidden.has(payee.id))) {
        return t('filter.onlyNoPayee');
      }
      if (hidden.size === 1 && names.length === 1) {
        return t('filter.chips.notPayee', { name: names[0] });
      }
      const { full } = named(names, hidden.size);
      return {
        value: t('filter.allPayeesExcept', { count: hidden.size }),
        full: full && t('filter.chips.notPayee', { name: full }),
      };
    };

    const tagKeyValue = (): string => {
      const condition = t(`filter.tagKeyOps.${state.tagKeyOp}`);
      const key = state.tagKey;
      return state.tagKeyOp === 'contains' || state.tagKeyOp === 'notContains'
        ? t('filter.values.tagKeyTerm', { key, condition, value: state.tagKeyValue })
        : t('filter.values.tagKey', { key, condition });
    };

    const valueOf: Record<TransactionFilterName, () => string | FilterValue> = {
      report: reportValue,
      accounts: accountsValue,
      date: () => text.date(state),
      amount: amountValue,
      category: () =>
        named(
          state.categoryIds
            .map((id) => (isSpecialCategoryFilterId(id) ? categoryTypeLabels[id] : records.categories.get(id)))
            .filter((name): name is string => name !== undefined),
          state.categoryIds.length,
        ),
      payee: payeeValue,
      tags: () => named(namesIn(records.tags, state.tagIds), state.tagIds.length),
      tagKey: tagKeyValue,
      status: () => named(state.statuses.map((status) => t(STATUS_LABEL_KEYS[status]))),
      attachments: () =>
        t(state.hasAttachments === 'yes' ? 'filter.chips.hasAttachments' : 'filter.chips.noAttachments'),
      currency: () => named(state.originalCurrencyCodes),
    };

    return appliedFilterNames(state, accountStatus).map((name) => {
      const value = valueOf[name]();
      return {
        name,
        label: t(`filter.names.${name}`),
        ...(typeof value === 'string' ? { value } : value),
      };
    });
  }, [records, payees, categoryTypeLabels, text, accountsText, formatNumber, t, tr, tb]);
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
