import { addDays, endOfMonth, format, parseISO } from 'date-fns';
import { isSpecialCategoryFilterId } from '@/lib/categoryUtils';
import { buildTransactionsHref } from '@/lib/transactions-href';
import { isUuid } from '@/lib/uuid';
import { MAX_FILTER_IDS } from '@/lib/payee-selection';
import {
  GroupByType,
  type FilterField,
  type FilterGroup,
  type ReportFilters,
  type ReportResult,
} from '@/types/custom-report';

/** The register filters a custom report's own filters translate into. */
export interface ReportRegisterFilters {
  accountIds: string[];
  categoryIds: string[];
  payeeIds: string[];
  /** The payees a payee condition in "all except" mode leaves out. */
  excludePayeeIds: string[];
  tagIds: string[];
  search: string;
}

const valuesOf = (value: string | string[]): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v) => typeof v === 'string' && v.length > 0);

/**
 * "Every payee but none" (an "all except" condition naming no payee) matches
 * every row, so a group holding one, whatever it is ORed with, filters
 * nothing: the backend's `filterGroupsNarrow` reads it the same way.
 */
const matchesEveryRow = (group: FilterGroup): boolean =>
  group.conditions.some((c) => c.field === 'payee' && c.exclude === true && valuesOf(c.value).length === 0);

/**
 * A list past what the Transactions URL holds (a report may name any number)
 * is left off: the register then lists more than the report, never fails to
 * open.
 */
const fitsUrl = (ids: string[]): string[] => (ids.length <= MAX_FILTER_IDS ? ids : []);

/**
 * A custom report's filters as the Transactions register can apply them, read
 * the way `getFilteredTransactions` (backend/src/reports/reports.service.ts)
 * reads them: advanced filter groups win over the legacy fields when any are
 * present, and the legacy `tagIds` filter nothing there, so they filter
 * nothing here either.
 *
 * The register ANDs one list per field and ORs within it, so only a group
 * whose conditions all name the same field can be carried over. A group that
 * ORs two fields, a field two groups constrain, a group of several text
 * conditions and a tag pattern (the register has no name pattern) cannot be
 * expressed and are left out: the register then lists more than the report,
 * never less, so a row the report showed is still there.
 */
export function reportRegisterFilters(filters: ReportFilters | null | undefined): ReportRegisterFilters {
  const groups = (filters?.filterGroups ?? []).filter(
    (g) => (g.conditions ?? []).length > 0 && !matchesEveryRow(g),
  );
  if (groups.length === 0) {
    return {
      accountIds: fitsUrl([...(filters?.accountIds ?? [])]),
      categoryIds: fitsUrl([...(filters?.categoryIds ?? [])]),
      payeeIds: fitsUrl([...(filters?.payeeIds ?? [])]),
      excludePayeeIds: [],
      tagIds: [],
      search: filters?.searchText ?? '',
    };
  }

  // How many groups constrain each field, and what a single-field group asks.
  const constrained = new Map<FilterField, number>();
  const asked = new Map<FilterField, string[]>();
  let excludedPayees: string[] = [];
  for (const group of groups) {
    const fields = new Set(group.conditions.map((c) => c.field));
    for (const field of fields) constrained.set(field, (constrained.get(field) ?? 0) + 1);
    if (fields.size !== 1) continue;
    const [field] = fields;
    if (field === 'text' && group.conditions.length !== 1) continue;
    // An "all except" payee condition carries over only alone in its group:
    // ORed with another payee condition it says something the register's one
    // list cannot.
    if (field === 'payee' && group.conditions.some((c) => c.exclude === true)) {
      if (group.conditions.length === 1) excludedPayees = valuesOf(group.conditions[0].value);
      continue;
    }
    const values = [...new Set(group.conditions.flatMap((c) => valuesOf(c.value)))];
    if (values.length > 0) asked.set(field, values);
  }
  const carried = (field: FilterField): string[] =>
    constrained.get(field) === 1 ? fitsUrl(asked.get(field) ?? []) : [];

  return {
    accountIds: carried('account'),
    categoryIds: carried('category'),
    payeeIds: carried('payee'),
    excludePayeeIds: constrained.get('payee') === 1 ? fitsUrl(excludedPayees) : [],
    tagIds: carried('tag'),
    search: carried('text')[0] ?? '',
  };
}

/**
 * Whether a report filters by category at all, in a form the register can take
 * ({@link reportRegisterFilters}) or not.
 */
export const reportNamesCategories = (filters: ReportFilters | null | undefined): boolean =>
  (filters?.categoryIds ?? []).length > 0 ||
  (filters?.filterGroups ?? []).some((group) => (group.conditions ?? []).some((c) => c.field === 'category'));

/** The pseudo-id of the "No group" row and filter entry (backend `NO_CATEGORY_GROUP`). */
const NO_GROUP_ID = 'none';

/**
 * The longest search string the server reads; it cuts the rest off. The
 * backend's `MAX_SEARCH_LENGTH` in
 * backend/src/transactions/transaction-search-query.util.ts, counted the same
 * way (UTF-16 code units, `String.prototype.slice`).
 */
export const MAX_TRANSACTION_SEARCH_LENGTH = 200;

/** A group name as one quoted search value, `\` and `"` escaped. */
const quotedGroupName = (name: string) => `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * The transaction search term that keeps the rows of any of the category
 * groups `ids` (a report's saved filter, or one row's group): `group:`
 * matches a category's EFFECTIVE group name, as the report's scope does, by
 * an exact, quoted match (`\` and `"` escaped). One group is `group:="A"`;
 * several are one value list, `group:="A"|"B"`, which matches any of them;
 * "No group" alone is `-group:*`.
 *
 * Null, so the report offers no drill, where the search language cannot say
 * the groups exactly: a group id with no known name; a name holding `*` (the
 * server reads any `*` as a glob, quoted or not, and refuses one in a list);
 * "No group" beside a named group (a search has no OR across terms, and
 * `-group:*` is a term of its own); or a term that, with the report's own
 * search text `ownSearch` before it, runs past
 * {@link MAX_TRANSACTION_SEARCH_LENGTH} and would be cut short. Each would
 * list rows the report never counted.
 */
export function categoryGroupsSearchTerm(
  ids: readonly string[],
  nameOf: (id: string) => string | undefined,
  ownSearch = '',
): string | null {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return null;
  let term: string;
  if (unique.includes(NO_GROUP_ID)) {
    if (unique.length > 1) return null;
    term = '-group:*';
  } else {
    const names: string[] = [];
    for (const id of unique) {
      const name = nameOf(id);
      if (!name || name.includes('*')) return null;
      names.push(quotedGroupName(name));
    }
    term = `group:=${names.join('|')}`;
  }
  const search = [ownSearch, term].filter(Boolean).join(' ');
  return search.length > MAX_TRANSACTION_SEARCH_LENGTH ? null : term;
}

/** {@link categoryGroupsSearchTerm} for one group, named `name`. */
export function categoryGroupSearchTerm(
  id: string,
  name: string | undefined,
  ownSearch = '',
): string | null {
  return categoryGroupsSearchTerm([id], () => name, ownSearch);
}

/**
 * Whether a report's saved category-group filter keeps it from drilling at
 * all: it names groups, the report is not grouped by Category group (whose
 * rows each pin one group), and the groups cannot be one search term.
 * `groupNames` must already hold every saved group's name.
 */
export function savedGroupFilterBlocksDrill(
  filters: ReportFilters | null | undefined,
  groupBy: string,
  groupNames: ReadonlyMap<string, string>,
): boolean {
  const saved = filters?.categoryGroupIds ?? [];
  if (saved.length === 0 || groupBy === GroupByType.CATEGORY_GROUP) return false;
  return (
    categoryGroupsSearchTerm(saved, (g) => groupNames.get(g), reportRegisterFilters(filters).search) === null
  );
}

/**
 * The dates a time-grouped cell covers, from the key `aggregateByTime`
 * (backend/src/reports/reports.service.ts) gives it: `yyyy`, `yyyy-MM`, or the
 * `yyyy-MM-dd` of a day or of a week's first day (date-fns' default, Sunday).
 */
function timeBucketRange(groupBy: string, key: string): { start: string; end: string } | null {
  const ymd = (d: Date) => format(d, 'yyyy-MM-dd');
  switch (groupBy) {
    case GroupByType.YEAR:
      return /^\d{4}$/.test(key) ? { start: `${key}-01-01`, end: `${key}-12-31` } : null;
    case GroupByType.MONTH:
      return /^\d{4}-\d{2}$/.test(key)
        ? { start: `${key}-01`, end: ymd(endOfMonth(parseISO(`${key}-01`))) }
        : null;
    case GroupByType.WEEK:
      return /^\d{4}-\d{2}-\d{2}$/.test(key) ? { start: key, end: ymd(addDays(parseISO(key), 6)) } : null;
    case GroupByType.DAY:
      return /^\d{4}-\d{2}-\d{2}$/.test(key) ? { start: key, end: key } : null;
    default:
      return null;
  }
}

/**
 * Where clicking a custom report's row, bar, slice or legend entry goes: the
 * Transactions register over the report's dates and its own filters, narrowed
 * to what was clicked. A listed transaction is opened on the page that holds
 * it and flashed; a category, payee or tag replaces the report's filter on
 * that field; a period narrows the dates to the period's, inside the report's.
 * A group the register cannot filter on (no payee, untagged) keeps the
 * report's filters alone.
 */
export function customReportDrillDownHref(
  filters: ReportFilters | null | undefined,
  result: Pick<ReportResult, 'groupBy' | 'timeframe'>,
  id: string,
  /**
   * The report reads transfer legs only (`config.transferMeasure`): a drill
   * stays on transfers. Its "No category" group is the transfers holding no
   * category, which the register's `uncategorized` filter leaves out, so it
   * opens every transfer under the report's filters, as a group the register
   * cannot filter on keeps them (docs/specs/transfer-categories.md section 8).
   */
  options: {
    transferMeasure?: boolean;
    /**
     * Category group names by id: the saved group filter's and, for a report
     * grouped by Category group, the rows'. The register's search names a
     * group by its name.
     */
    groupNames?: ReadonlyMap<string, string>;
  } = {},
): string | null {
  const register = reportRegisterFilters(filters);
  const { groupBy, timeframe } = result;
  // The groups the register must keep: the clicked row's, else the report's
  // saved ones. Where the search cannot say them exactly
  // (`categoryGroupsSearchTerm`), listing every group would show more than
  // the report, so there is no drill-down.
  let groupTerm: string | null = null;
  const savedGroups = filters?.categoryGroupIds ?? [];
  const groups = groupBy === GroupByType.CATEGORY_GROUP ? [id] : savedGroups;
  if (groups.length > 0) {
    groupTerm = categoryGroupsSearchTerm(groups, (g) => options.groupNames?.get(g), register.search);
    if (!groupTerm) return null;
  }
  const bucket = timeBucketRange(groupBy, id);
  // A period's dates, kept inside the report's: the first and last periods
  // usually start and end part-way through.
  const startDate =
    bucket && (!timeframe.startDate || timeframe.startDate < bucket.start) ? bucket.start : timeframe.startDate;
  const endDate = bucket && (!timeframe.endDate || timeframe.endDate > bucket.end) ? bucket.end : timeframe.endDate;
  const clicked = (by: GroupByType, valid: boolean, own: string[]): string[] =>
    groupBy === by && valid ? [id] : own;
  const clickedCategories = clicked(
    GroupByType.CATEGORY,
    isUuid(id) || isSpecialCategoryFilterId(id),
    register.categoryIds,
  );
  const categoryIds = !options.transferMeasure
    ? clickedCategories
    : clickedCategories.length === 0 ||
        (clickedCategories.length === 1 && clickedCategories[0] === 'uncategorized')
      ? ['transfer']
      : clickedCategories;
  const payeeIds = clicked(GroupByType.PAYEE, isUuid(id), register.payeeIds);
  const tagIds = clicked(GroupByType.TAG, isUuid(id), register.tagIds);
  // An ungrouped list's rows carry the transaction id; its one aggregate cell
  // carries `total`.
  const targetTransactionId = groupBy === GroupByType.NONE && isUuid(id) ? id : undefined;

  return buildTransactionsHref({
    accountIds: register.accountIds,
    // A named account may be closed; the stored Show Accounts toggle would
    // otherwise prune it from the filter (the Institutions-page precedent).
    accountStatus: register.accountIds.length > 0 ? 'all' : undefined,
    categoryIds,
    payeeIds,
    // A clicked payee row names its payee, which replaces the report's own.
    excludePayeeIds: groupBy === GroupByType.PAYEE ? undefined : register.excludePayeeIds,
    tagIds,
    search: [register.search, groupTerm].filter(Boolean).join(' ') || undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    targetTransactionId,
  });
}
