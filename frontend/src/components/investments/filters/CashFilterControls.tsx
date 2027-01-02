'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { DateFilterFields } from '@/components/filters/DateFilterFields';
import {
  matchFilterSuggestions,
  MAX_FILTER_SUGGESTIONS,
  notChosen,
  periodSuggestions,
  yearSuggestion,
  type PatchSuggestion,
} from '@/components/filters/filter-suggestions';
import { FilterBar } from '@/components/filters/FilterBar';
import { FilterPanel } from '@/components/filters/FilterPanel';
import { FilterSearch } from '@/components/filters/FilterSearch';
import { FilterSection } from '@/components/filters/FilterSection';
import { useFilterControls } from '@/components/filters/useFilterControls';
import { useFilterText, type FilterText, type FilterValue } from '@/components/filters/useFilterText';
import { useSavedFilters } from '@/components/filters/useSavedFilters';
import { SearchInterpretationLine } from '@/components/transactions/SearchInterpretationLine';
import { SearchSyntaxHelp } from '@/components/transactions/SearchSyntaxHelp';
import { MultiSelectList } from '@/components/ui/MultiSelectList';
import {
  buildCategoryLabelMap,
  buildCategoryTreeOptions,
  buildDescendantIdSet,
} from '@/lib/categoryUtils';
import {
  EMPTY_CASH_FILTERS,
  WITHOUT_CASH_FILTER,
  cashFilterNames,
  cashFiltersFromSaved,
  isCashFiltered,
  savedFromCashFilters,
  type CashFilterName,
  type CashFilterValues,
} from '@/lib/investment-register-filters';
import type { RegisterFilterOptions, SearchInterpretation } from '@/types/transaction';

interface CashFilterControlsProps {
  value: CashFilterValues;
  onChange: (next: CashFilterValues) => void;
  /** The payees and categories this register's rows use (`useCashFilterOptions`). */
  options: RegisterFilterOptions;
  /** How the server read the applied search, from the register's response. */
  searchInterpretation?: SearchInterpretation;
  /** How many rows match; `null` while they are not known. */
  matching: number | null;
}

/**
 * A cash register's filters, the same wherever one is drawn: the Investments
 * page's cash view and the investment account's own page.
 */
export function CashFilterControls({
  value,
  onChange,
  options,
  searchInterpretation,
  matching,
}: CashFilterControlsProps) {
  const t = useTranslations('transactions');
  const text = useFilterText();
  const { payees, categories } = options;
  const active = isCashFiltered(value);
  const controls = useFilterControls({
    value,
    empty: EMPTY_CASH_FILTERS,
    active,
    onChange,
    recordLists: ['categoryIds', 'payeeIds'],
  });

  const payeeOptions = useMemo(
    () =>
      [...payees]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((payee) => ({ value: payee.id, label: payee.name })),
    [payees],
  );
  const payeeNames = useMemo(() => new Map(payees.map((p) => [p.id, p.name])), [payees]);
  const categoryLabels = useMemo(() => buildCategoryLabelMap(categories), [categories]);
  const categoryOptions = useMemo(() => buildCategoryTreeOptions(categories), [categories]);

  const describe = (filters: CashFilterValues): FilterText[] => {
    const named = (names: ReadonlyMap<string, string>, ids: string[]) =>
      text.named(ids.map((id) => names.get(id)).filter((name) => name !== undefined), ids.length);
    const valueOf: Record<CashFilterName, () => FilterValue> = {
      date: () => ({ value: text.date(filters) }),
      category: () => named(categoryLabels, filters.categoryIds),
      payee: () => named(payeeNames, filters.payeeIds),
    };
    return cashFilterNames(filters).map((name) => ({
      name,
      label: t(`filter.names.${name}`),
      ...valueOf[name](),
    }));
  };
  const described = describe(value);
  const section = (name: CashFilterName) => ({
    name,
    label: t(`filter.names.${name}`),
    value: described.find((filter) => filter.name === name)?.value,
    full: described.find((filter) => filter.name === name)?.full,
  });

  const candidates = useMemo<PatchSuggestion<CashFilterValues>[]>(
    () => [
      ...notChosen(payeeOptions, value.payeeIds).map((o) => ({
        id: `payee-${o.value}`,
        label: o.label,
        kind: t('filter.suggestions.payee'),
        patch: { payeeIds: [...value.payeeIds, o.value] },
      })),
      ...notChosen(
        [...categoryLabels].map(([id, label]) => ({ value: id, label })),
        value.categoryIds,
      ).map((o) => ({
        id: `category-${o.value}`,
        label: o.label,
        kind: t('filter.suggestions.category'),
        // With the ones under it, as ticking it in the panel does.
        patch: {
          categoryIds: [
            ...new Set([...value.categoryIds, ...buildDescendantIdSet(categories, o.value)]),
          ],
        },
      })),
      ...periodSuggestions(t, value.timePeriod),
    ],
    [payeeOptions, categories, categoryLabels, value.payeeIds, value.categoryIds, value.timePeriod, t],
  );
  const suggestions = useMemo(
    () =>
      [
        ...yearSuggestion(t, controls.searchText),
        ...matchFilterSuggestions(candidates, controls.searchText),
      ].slice(0, MAX_FILTER_SUGGESTIONS),
    [candidates, controls.searchText, t],
  );
  const saved = useSavedFilters({
    surface: 'investmentCash',
    current: savedFromCashFilters(value),
    describe: (values) => {
      const filters = cashFiltersFromSaved(values);
      return text.summary(describe(filters), filters.search);
    },
    onApply: (values) => controls.replace(cashFiltersFromSaved(values)),
  });

  const results = matching === null ? null : t('list.noMatch.count', { count: matching });

  return (
    <>
      <FilterBar
        inset="card"
        search={
          <FilterSearch
            label={t('filter.fields.search')}
            placeholder={t('filter.searchPlaceholder')}
            value={controls.searchText}
            onChange={controls.setSearchText}
            onSubmit={controls.submitSearch}
            onHold={controls.holdSearch}
            suggestions={suggestions}
            onChoose={(suggestion) => controls.applyTyped(suggestion.patch)}
            trailing={<SearchSyntaxHelp onExample={controls.setSearchText} />}
          />
        }
        filters={described.map((filter) => ({
          ...filter,
          editable: true,
          onRemove: () =>
            controls.remove(WITHOUT_CASH_FILTER[filter.name as CashFilterName], filter.label),
        }))}
        results={results}
        canClear={controls.canClear}
        onClearAll={controls.clear}
        canUndo={controls.canUndo}
        removedLabel={controls.removedLabel}
        onUndo={controls.undo}
        saved={saved}
        note={
          value.search !== '' && <SearchInterpretationLine interpretation={searchInterpretation} />
        }
      />
      <FilterPanel
        saved={saved}
        canClear={controls.canClear}
        onClearAll={controls.clear}
        results={results}
        doneLabel={
          matching === null
            ? t('filter.showResultsUnknown')
            : t('filter.showResults', { count: matching })
        }
      >
        <FilterSection {...section('date')}>
          <DateFilterFields value={value} onChange={controls.patch} />
        </FilterSection>
        <FilterSection {...section('category')}>
          <MultiSelectList
            variant="panel"
            options={categoryOptions}
            value={value.categoryIds}
            onChange={(categoryIds) => controls.patch({ categoryIds })}
            searchLabel={t('filter.find.category')}
            ariaLabel={t('filter.names.category')}
            autoFocusSearch
          />
        </FilterSection>
        <FilterSection {...section('payee')}>
          <MultiSelectList
            variant="panel"
            options={payeeOptions}
            value={value.payeeIds}
            onChange={(payeeIds) => controls.patch({ payeeIds })}
            searchLabel={t('filter.find.payee')}
            ariaLabel={t('filter.names.payee')}
            autoFocusSearch
          />
        </FilterSection>
      </FilterPanel>
    </>
  );
}
