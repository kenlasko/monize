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
import { FilterChoices } from '@/components/filters/FilterChoices';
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
  EMPTY_BROKERAGE_FILTERS,
  WITHOUT_BROKERAGE_FILTER,
  brokerageFilterNames,
  brokerageFiltersFromSaved,
  isBrokerageFiltered,
  savedFromBrokerageFilters,
  type BrokerageFilterName,
  type BrokerageFilterValues,
} from '@/lib/investment-register-filters';
import type { InvestmentRegisterFilterSecurity } from '@/types/investment';
import type { SearchInterpretation } from '@/types/transaction';
import { useBrokerageFilterLabels } from './useBrokerageFilterLabels';

/** Every action a trade can have, with the catalog's name for it. */
const ACTIONS: ReadonlyArray<readonly [action: string, labelKey: string]> = [
  ['BUY', 'transactionList.actionBuy'],
  ['SELL', 'transactionList.actionSell'],
  ['DIVIDEND', 'transactionList.actionDividend'],
  ['INTEREST', 'transactionList.actionInterest'],
  ['CAPITAL_GAIN', 'transactionList.actionCapitalGain'],
  ['REINVEST', 'transactionList.actionReinvest'],
  ['SPLIT', 'transactionList.actionSplit'],
  ['TRANSFER_IN', 'transactionList.actionTransferIn'],
  ['TRANSFER_OUT', 'transactionList.actionTransferOut'],
  ['ADD_SHARES', 'transactionList.actionAddShares'],
  ['REMOVE_SHARES', 'transactionList.actionRemoveShares'],
  ['REINVEST_INTEREST', 'transactionList.actionReinvestInterest'],
  ['REINVEST_CAPITAL_GAIN_SHORT', 'transactionList.actionReinvestCapitalGainShort'],
  ['REINVEST_CAPITAL_GAIN_LONG', 'transactionList.actionReinvestCapitalGainLong'],
  ['CAPITAL_GAIN_SHORT', 'transactionList.actionCapitalGainShort'],
  ['CAPITAL_GAIN_LONG', 'transactionList.actionCapitalGainLong'],
  ['REDEEM', 'transactionList.actionRedeem'],
  ['RETURN_OF_CAPITAL', 'transactionList.actionReturnOfCapital'],
  ['SHORT_SELL', 'transactionList.actionShortSell'],
  ['BUY_TO_COVER', 'transactionList.actionBuyToCover'],
  ['CAPITAL_GAIN_MEDIUM', 'transactionList.actionCapitalGainMedium'],
  ['REINVEST_CAPITAL_GAIN_MEDIUM', 'transactionList.actionReinvestCapitalGainMedium'],
  ['MISC_INCOME', 'transactionList.actionMiscIncome'],
  ['MISC_EXPENSE', 'transactionList.actionMiscExpense'],
  ['OPTION_GRANT', 'transactionList.actionOptionGrant'],
  ['OPTION_VEST', 'transactionList.actionOptionVest'],
  ['OPTION_EXERCISE', 'transactionList.actionOptionExercise'],
  ['OPTION_EXPIRE', 'transactionList.actionOptionExpire'],
  ['BUY_TO_OPEN', 'transactionList.actionBuyToOpen'],
  ['SELL_TO_CLOSE', 'transactionList.actionSellToClose'],
  ['SELL_TO_OPEN', 'transactionList.actionSellToOpen'],
  ['BUY_TO_CLOSE', 'transactionList.actionBuyToClose'],
  ['EXPIRATION', 'transactionList.actionExpiration'],
  ['EXERCISE', 'transactionList.actionExercise'],
  ['ASSIGNMENT', 'transactionList.actionAssignment'],
  ['ADJUST_COST_BASIS', 'transactionList.actionAdjustCostBasis'],
];

interface BrokerageFilterControlsProps {
  value: BrokerageFilterValues;
  onChange: (next: BrokerageFilterValues) => void;
  /** The securities this register's rows trade, sorted by symbol. */
  securities: readonly InvestmentRegisterFilterSecurity[];
  /**
   * The actions this register's rows use, which the panel offers instead of
   * all thirty-odd. Empty (still loading, or the lookup failed) is no
   * information, so every action stays on offer.
   */
  actions: readonly string[];
  /** How the server read the applied search, from the register's response. */
  searchInterpretation?: SearchInterpretation;
  /** How many rows match; `null` where the surface does not say. */
  matching: number | null;
}

/** A brokerage register's filters: the bar in its card, and the panel it opens. */
export function BrokerageFilterControls({
  value,
  onChange,
  securities,
  actions,
  searchInterpretation,
  matching,
}: BrokerageFilterControlsProps) {
  const t = useTranslations('investments');
  const tTx = useTranslations('transactions');
  const tc = useTranslations('common');
  const text = useFilterText();
  const controls = useFilterControls({
    value,
    empty: EMPTY_BROKERAGE_FILTERS,
    active: isBrokerageFiltered(value),
    onChange,
    recordLists: ['securityIds'],
  });
  const securityIds = useMemo(() => value.securityIds ?? [], [value.securityIds]);

  const securityOptions = useMemo(
    () =>
      securities.map((security) => ({
        value: security.id,
        label: security.name
          ? t('transactionList.securityOption', { symbol: security.symbol, name: security.name })
          : security.symbol,
      })),
    [securities, t],
  );
  // The action chosen stays on offer whatever the rows hold: a filter must be
  // visible in the control that set it.
  const actionOptions = useMemo(() => {
    const used = new Set(actions);
    return ACTIONS.filter(([action]) => used.size === 0 || used.has(action) || action === value.action).map(
      ([action, labelKey]) => ({ value: action, label: t(labelKey) }),
    );
  }, [actions, value.action, t]);

  const labels = useBrokerageFilterLabels();
  const describe = (filters: BrokerageFilterValues): FilterText[] => {
    const ids = filters.securityIds ?? [];
    const valueOf: Record<BrokerageFilterName, () => FilterValue> = {
      review: () => ({ value: t('transactionList.chargeReviewFilter') }),
      symbol: () =>
        text.named(
          ids
            .map((id) => securities.find((security) => security.id === id)?.symbol)
            .filter((symbol) => symbol !== undefined),
          ids.length,
        ),
      action: () => {
        const known = ACTIONS.find(([action]) => action === filters.action);
        return { value: known ? t(known[1]) : (filters.action ?? '') };
      },
      date: () => ({ value: text.date(filters) }),
    };
    return brokerageFilterNames(filters).map((name) => ({
      name,
      label: labels[name],
      ...valueOf[name](),
    }));
  };
  const described = describe(value);
  const section = (name: BrokerageFilterName) => ({
    name,
    label: labels[name],
    value: described.find((filter) => filter.name === name)?.value,
    full: described.find((filter) => filter.name === name)?.full,
  });

  const candidates = useMemo<PatchSuggestion<BrokerageFilterValues>[]>(
    () => [
      ...notChosen(securityOptions, securityIds).map((o) => ({
        id: `symbol-${o.value}`,
        label: o.label,
        kind: t('transactionList.symbolFilterLabel'),
        patch: { securityIds: [...securityIds, o.value] },
      })),
      ...actionOptions
        .filter((o) => o.value !== value.action)
        .map((o) => ({
          id: `action-${o.value}`,
          label: o.label,
          kind: t('transactionList.actionFilterLabel'),
          patch: { action: o.value },
        })),
      ...periodSuggestions(tTx, value.timePeriod),
    ],
    [securityOptions, securityIds, actionOptions, value.action, value.timePeriod, t, tTx],
  );
  const suggestions = useMemo(
    () =>
      [
        ...yearSuggestion(tTx, controls.searchText),
        ...matchFilterSuggestions(candidates, controls.searchText),
      ].slice(0, MAX_FILTER_SUGGESTIONS),
    [candidates, controls.searchText, tTx],
  );
  const saved = useSavedFilters({
    surface: 'investmentTrades',
    current: savedFromBrokerageFilters(value),
    describe: (values) => {
      const filters = brokerageFiltersFromSaved(values);
      return text.summary(describe(filters), filters.search);
    },
    onApply: (values) => controls.replace(brokerageFiltersFromSaved(values)),
  });

  const results = matching === null ? null : tTx('list.noMatch.count', { count: matching });

  return (
    <>
      <FilterBar
        inset="card"
        search={
          <FilterSearch
            label={tTx('filter.fields.search')}
            placeholder={tTx('filter.searchPlaceholder')}
            value={controls.searchText}
            onChange={controls.setSearchText}
            onSubmit={controls.submitSearch}
            onHold={controls.holdSearch}
            suggestions={suggestions}
            onChoose={(suggestion) => controls.applyTyped(suggestion.patch)}
            trailing={<SearchSyntaxHelp onExample={controls.setSearchText} variant="investments" />}
          />
        }
        filters={described.map((filter) => ({
          ...filter,
          editable: filter.name !== 'review',
          onRemove: () =>
            controls.remove(
              WITHOUT_BROKERAGE_FILTER[filter.name as BrokerageFilterName],
              filter.label,
            ),
        }))}
        results={results}
        canClear={controls.canClear}
        onClearAll={controls.clear}
        canUndo={controls.canUndo}
        removedLabel={controls.removedLabel}
        onUndo={controls.undo}
        saved={saved}
        note={value.search && <SearchInterpretationLine interpretation={searchInterpretation} />}
      />
      <FilterPanel
        saved={saved}
        canClear={controls.canClear}
        onClearAll={controls.clear}
        results={results}
        doneLabel={
          matching === null
            ? tTx('filter.showResultsUnknown')
            : tTx('filter.showResults', { count: matching })
        }
      >
        <FilterSection {...section('symbol')}>
          <MultiSelectList
            variant="panel"
            options={securityOptions}
            value={securityIds}
            onChange={(ids) => controls.patch({ securityIds: ids.length > 0 ? ids : undefined })}
            searchLabel={t('transactionList.findSymbol')}
            ariaLabel={labels.symbol}
            autoFocusSearch
          />
        </FilterSection>
        <FilterSection {...section('action')}>
          <FilterChoices
            ariaLabel={labels.action}
            options={[{ value: '', label: tc('filters.any') }, ...actionOptions]}
            neutral=""
            isPressed={(action) => (value.action ?? '') === action}
            onChoose={(action) => controls.patch({ action: action || undefined })}
          />
        </FilterSection>
        <FilterSection {...section('date')}>
          <DateFilterFields value={value} onChange={controls.patch} />
        </FilterSection>
      </FilterPanel>
    </>
  );
}
