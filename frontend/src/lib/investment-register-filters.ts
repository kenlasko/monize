import { hasDates, isNamedPeriod, readPeriod, type PeriodFilter } from '@/lib/period-filter';
import {
  filterValues,
  savedList,
  savedText,
  type SavedFilterValues,
} from '@/lib/saved-filters';

/** What a brokerage register can be narrowed by. */
export interface BrokerageFilterValues extends PeriodFilter {
  /** The rows of any of these securities. */
  securityIds?: string[];
  action?: string;
  /**
   * The search box: the Transactions search grammar over a trade's own fields
   * (`docs/specs/advanced-search.md` section 15).
   */
  search?: string;
  /**
   * Only the rows whose fees and taxes the charge lines migration left for
   * review (`docs/specs/investment-charges.md` section 11.3), set from the
   * notice above the register.
   */
  needsChargeReview?: boolean;
  /** From a saved filter: an id whose record is gone still counts. */
  fromSaved?: boolean;
}

/**
 * What a cash register can be narrowed by: who, what for, when, and a search
 * in the Transactions page's syntax.
 */
export interface CashFilterValues extends Required<PeriodFilter> {
  payeeIds: string[];
  categoryIds: string[];
  /** The search box, sent to `GET /transactions` as its `search`. */
  search: string;
  /** From a saved filter: an id whose record is gone still counts. */
  fromSaved?: boolean;
}

export const EMPTY_BROKERAGE_FILTERS: BrokerageFilterValues = {};

export const EMPTY_CASH_FILTERS: CashFilterValues = {
  payeeIds: [],
  categoryIds: [],
  timePeriod: '',
  startDate: '',
  endDate: '',
  search: '',
};

/** A filter as the reader sees it: one name, one chip, one section of the panel. */
export type BrokerageFilterName = 'review' | 'symbol' | 'action' | 'date';
export type CashFilterName = 'date' | 'category' | 'payee';

const NO_DATES = { timePeriod: '', startDate: '', endDate: '' };

/** The change that takes each filter off, in the order the panel lists them. */
export const WITHOUT_BROKERAGE_FILTER: Record<BrokerageFilterName, Partial<BrokerageFilterValues>> = {
  review: { needsChargeReview: undefined },
  symbol: { securityIds: undefined },
  action: { action: undefined },
  date: NO_DATES,
};
export const WITHOUT_CASH_FILTER: Record<CashFilterName, Partial<CashFilterValues>> = {
  date: NO_DATES,
  category: { categoryIds: [] },
  payee: { payeeIds: [] },
};

/** The filters in force. The search is not one: its text stays in its box. */
export function brokerageFilterNames(filters: BrokerageFilterValues): BrokerageFilterName[] {
  const applies: Record<BrokerageFilterName, boolean> = {
    review: !!filters.needsChargeReview,
    symbol: !!filters.securityIds?.length,
    action: !!filters.action,
    date: hasDates(filters),
  };
  return (Object.keys(applies) as BrokerageFilterName[]).filter((name) => applies[name]);
}

export function cashFilterNames(filters: CashFilterValues): CashFilterName[] {
  const applies: Record<CashFilterName, boolean> = {
    date: hasDates(filters),
    category: filters.categoryIds.length > 0,
    payee: filters.payeeIds.length > 0,
  };
  return (Object.keys(applies) as CashFilterName[]).filter((name) => applies[name]);
}

/** What a brokerage register asks the server for, its paging and order aside. */
export const brokerageFilterQuery = (filters: BrokerageFilterValues) => ({
  securityIds: filters.securityIds?.length ? filters.securityIds : undefined,
  action: filters.action,
  search: filters.search?.trim() ? filters.search : undefined,
  startDate: filters.startDate,
  endDate: filters.endDate,
  needsChargeReview: filters.needsChargeReview || undefined,
});

/** The same for a cash register. */
export const cashFilterQuery = (filters: Partial<CashFilterValues>) => ({
  payeeIds: filters.payeeIds?.length ? filters.payeeIds : undefined,
  categoryIds: filters.categoryIds?.length ? filters.categoryIds : undefined,
  startDate: filters.startDate || undefined,
  endDate: filters.endDate || undefined,
  search: filters.search?.trim() ? filters.search : undefined,
});

/** Whether a brokerage register is narrowed at all. A blank search narrows nothing. */
export const isBrokerageFiltered = (filters: BrokerageFilterValues | undefined): boolean =>
  !!filters && (brokerageFilterNames(filters).length > 0 || !!filters.search?.trim());

export const isCashFiltered = (filters: CashFilterValues): boolean =>
  cashFilterNames(filters).length > 0 || filters.search.trim() !== '';

/** The dates as they are saved: a named period by its name, so it moves with the calendar. */
const savedDates = ({ timePeriod, startDate, endDate }: PeriodFilter) =>
  isNamedPeriod(timePeriod)
    ? { timePeriod: timePeriod === 'all_dates' ? '' : timePeriod }
    : { startDate, endDate };

const datesFromSaved = (values: SavedFilterValues): Required<PeriodFilter> => {
  const startDate = savedText(values, 'startDate');
  const endDate = savedText(values, 'endDate');
  return {
    timePeriod: readPeriod(savedText(values, 'timePeriod'), startDate, endDate),
    startDate,
    endDate,
  };
};

export function savedFromBrokerageFilters(filters: BrokerageFilterValues): SavedFilterValues {
  return filterValues({
    securityIds: filters.securityIds,
    action: filters.action,
    search: filters.search?.trim(),
    ...savedDates(filters),
    needsChargeReview: filters.needsChargeReview ? 'yes' : '',
  });
}

export function brokerageFiltersFromSaved(values: SavedFilterValues): BrokerageFilterValues {
  const securityIds = savedList(values, 'securityIds');
  return {
    securityIds: securityIds.length > 0 ? securityIds : undefined,
    action: savedText(values, 'action') || undefined,
    search: savedText(values, 'search'),
    ...datesFromSaved(values),
    needsChargeReview: savedText(values, 'needsChargeReview') === 'yes' || undefined,
    fromSaved: true,
  };
}

export function savedFromCashFilters(filters: CashFilterValues): SavedFilterValues {
  return filterValues({
    payeeIds: filters.payeeIds,
    categoryIds: filters.categoryIds,
    search: filters.search.trim(),
    ...savedDates(filters),
  });
}

export function cashFiltersFromSaved(values: SavedFilterValues): CashFilterValues {
  return {
    payeeIds: savedList(values, 'payeeIds'),
    categoryIds: savedList(values, 'categoryIds'),
    search: savedText(values, 'search'),
    ...datesFromSaved(values),
    fromSaved: true,
  };
}
