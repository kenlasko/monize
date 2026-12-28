import { buildTransactionsHref } from '@/lib/transactions-href';
import { MAX_FILTER_IDS } from '@/lib/payee-selection';
import {
  categoryGroupsSearchTerm,
  MAX_TRANSACTION_SEARCH_LENGTH,
  reportNamesCategories,
  reportRegisterFilters,
} from '@/lib/custom-report-links';
import type { ReportFilters, ReportTimeframe } from '@/types/custom-report';
import {
  PivotField,
  PivotPercentOf,
  type PivotAxisConfig,
  type PivotFigure,
  type PivotHeader,
  type PivotResult,
} from '@/types/pivot';

/**
 * Whether two axes group by the same thing, which leaves nothing to lay out:
 * one field twice (two tag keys are two fields), or Category beside Income and
 * expenses, which is the category tree again. The server's `validatePivotLayout`.
 */
export function isSamePivotAxis(a: PivotAxisConfig<string>, b: PivotAxisConfig<string>): boolean {
  const groupedBy = ({ field }: PivotAxisConfig<string>) =>
    field === PivotField.INCOME_EXPENSE ? PivotField.CATEGORY : field;
  const key = ({ tagKey }: PivotAxisConfig<string>) => (tagKey ?? '').trim().toLowerCase();
  return groupedBy(a) === groupedBy(b) && key(a) === key(b);
}

/**
 * The same table with rows and columns swapped, so a reader can turn it
 * without a second request. A share of the row becomes a share of the
 * column: it is still the same figure over the same whole.
 */
export function transposePivot<F extends string>(pivot: PivotResult<F>): PivotResult<F> {
  const cells: Record<string, Record<string, PivotFigure>> = {};
  for (const [rowKey, line] of Object.entries(pivot.cells)) {
    for (const [columnKey, figure] of Object.entries(line)) {
      (cells[columnKey] ??= {})[rowKey] = figure;
    }
  }
  const percentOf =
    pivot.percentOf === PivotPercentOf.ROW
      ? PivotPercentOf.COLUMN
      : pivot.percentOf === PivotPercentOf.COLUMN
        ? PivotPercentOf.ROW
        : pivot.percentOf;
  return {
    rows: pivot.columns,
    columns: pivot.rows,
    cells,
    rowTotals: pivot.columnTotals,
    columnTotals: pivot.rowTotals,
    grandTotal: pivot.grandTotal,
    percentOf,
    ...(pivot.reconciliation ? { reconciliation: pivot.reconciliation } : {}),
    ...(pivot.realized ? { realized: pivot.realized } : {}),
  };
}

/**
 * The headers left showing once the subtotals in `collapsed` are folded: a
 * folded subtotal keeps its own line and hides every header nested under it.
 */
export function visiblePivotHeaders(headers: readonly PivotHeader[], collapsed: ReadonlySet<string>): PivotHeader[] {
  const visible: PivotHeader[] = [];
  let hiddenBelow: number | null = null;
  for (const header of headers) {
    if (hiddenBelow !== null) {
      if (header.depth > hiddenBelow) continue;
      hiddenBelow = null;
    }
    visible.push(header);
    if (header.subtotal && collapsed.has(header.key)) hiddenBelow = header.depth;
  }
  return visible;
}

/** The figure's text: its value, or its known part marked, or nothing known. */
export function pivotFigureText(
  figure: PivotFigure | undefined,
  format: (value: number) => string,
  labels: { knownPart: (amount: string) => string; partial: string; unknown: string },
): string {
  if (!figure) return '';
  const text =
    figure.value !== null
      ? format(figure.value)
      : figure.knownValue !== undefined
        ? labels.knownPart(format(figure.knownValue))
        : labels.unknown;
  return figure.incomplete ? `${text} ${labels.partial}`.trim() : text;
}

/** A tag name as one quoted search value, `\` and `"` escaped. */
const quoted = (name: string) => `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Where clicking a pivot cell, a row or column total, or the grand total goes:
 * the Transactions register over the report's own filters and dates, narrowed
 * to what each header in `pinned` names (docs/specs/custom-report-pivot.md
 * section 4), the report's own tag filter kept. Untagged is the `-has:tag`
 * search term. A section of an Income and expenses axis pins its category
 * types, or the categories its lines hold where the report already filters by
 * category or a type would list another section's, and `is:transfer` or
 * `-is:transfer` with them. A header the register cannot narrow to (no payee, a
 * payee known only by name, no value of a tag key, no category of a transfer)
 * gives null, so its figures do not link rather than open a register that
 * lists more than they hold. When two
 * headers pin tags, the second becomes a `tag:=` search term, which the
 * register ANDs, as does a header's tags beside a report tag filter they are
 * not part of; two headers pinning accounts give the accounts both name.
 * Null too where a category group cannot be said exactly, as the one-axis
 * drill-down refuses it, or the search grows too long.
 */
export function pivotDrillDownHref(
  filters: ReportFilters | null | undefined,
  timeframe: ReportTimeframe,
  pinned: ReadonlyArray<PivotHeader | undefined>,
  options: { transferMeasure?: boolean; groupNames?: ReadonlyMap<string, string> } = {},
): string | null {
  const register = reportRegisterFilters(filters);
  let categoryIds = register.categoryIds;
  let payeeIds = register.payeeIds;
  let excludePayeeIds: string[] | undefined = register.excludePayeeIds;
  let accountIds = register.accountIds;
  let tagIds = register.tagIds;
  let tagsPinned = false;
  const terms: string[] = [];
  let groupPinned: { id: string; name: string } | null = null;
  let startDate = timeframe.startDate;
  let endDate = timeframe.endDate;

  for (const header of pinned) {
    if (!header) continue;
    const drill = header.drill;
    if (!drill) {
      if (header.special !== 'untagged') return null;
      terms.push('-has:tag');
      continue;
    }
    if (drill.categoryId) categoryIds = [drill.categoryId];
    if (drill.categoryTypes || drill.heldCategoryIds) {
      const ids = !drill.categoryTypes || reportNamesCategories(filters) ? drill.heldCategoryIds : drill.categoryTypes;
      if (!ids || ids.length > MAX_FILTER_IDS) return null;
      categoryIds = ids;
    }
    // A category is held by purchases and transfer legs alike; these two
    // pseudo-ids already list one kind only.
    if (drill.transfers !== undefined && !(categoryIds.length === 1 && ['transfer', 'uncategorized'].includes(categoryIds[0]))) {
      terms.push(drill.transfers ? 'is:transfer' : '-is:transfer');
    }
    if (drill.categoryGroupId) groupPinned = { id: drill.categoryGroupId, name: header.label };
    if (drill.payeeId) {
      payeeIds = [drill.payeeId];
      excludePayeeIds = undefined;
    }
    if (drill.accountIds && drill.accountIds.length > 0) {
      // Within what the report, and any header before this one, already named.
      const own = accountIds;
      const ids = own.length > 0 ? drill.accountIds.filter((id) => own.includes(id)) : drill.accountIds;
      if (ids.length > 0 && ids.length <= MAX_FILTER_IDS) accountIds = ids;
    }
    if (drill.tagIds && drill.tagIds.length > 0) {
      // The tag filter narrows to the header's tags only where nothing else
      // already chose tags, or where the header's are among the report's own:
      // a Tag key value under a report filtered to another tag, or a second
      // tag header, is a `tag:=` term the register ANDs with the filter.
      const own = tagIds;
      const replaces =
        !tagsPinned &&
        drill.tagIds.length <= MAX_FILTER_IDS &&
        (own.length === 0 || drill.tagIds.every((id) => own.includes(id)));
      tagsPinned = true;
      if (replaces) {
        tagIds = drill.tagIds;
      } else {
        const names = drill.tagNames ?? [];
        // The search reads any `*` as a wildcard, so such a name cannot be
        // said exactly, and the register would list more than the figure.
        if (names.length === 0 || names.some((name) => name.includes('*'))) return null;
        terms.push(`tag:=${names.map(quoted).join('|')}`);
      }
    }
    if (drill.startDate && (!startDate || drill.startDate > startDate)) startDate = drill.startDate;
    if (drill.endDate && (!endDate || drill.endDate < endDate)) endDate = drill.endDate;
  }

  // The pinned group, else the report's saved ones, as one exact search term.
  const groups = groupPinned ? [groupPinned.id] : (filters?.categoryGroupIds ?? []);
  // The report's own text goes last: a quote it leaves open runs to the end.
  const own = register.search ? [register.search] : [];
  if (groups.length > 0) {
    const nameOf = (id: string) => (groupPinned?.id === id ? groupPinned.name : options.groupNames?.get(id));
    const term = categoryGroupsSearchTerm(groups, nameOf, [...terms, ...own].join(' '));
    if (!term) return null;
    terms.push(term);
  }

  if (options.transferMeasure && (categoryIds.length === 0 || (categoryIds.length === 1 && categoryIds[0] === 'uncategorized'))) {
    categoryIds = ['transfer'];
  }
  const search = [...terms, ...own].join(' ');
  if (search.length > MAX_TRANSACTION_SEARCH_LENGTH) return null;

  return buildTransactionsHref({
    accountIds,
    accountStatus: accountIds.length > 0 ? 'all' : undefined,
    categoryIds,
    payeeIds,
    excludePayeeIds,
    tagIds,
    search: search || undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
  });
}

/**
 * {@link pivotDrillDownHref} for one report's result, each pair of headers
 * worked out once: a table asks of every figure whether it links before it
 * draws it, and again when one is clicked.
 */
export function pivotDrillDownHrefs(
  filters: ReportFilters | null | undefined,
  timeframe: ReportTimeframe,
  options: { transferMeasure?: boolean; groupNames?: ReadonlyMap<string, string> } = {},
): (row: PivotHeader | undefined, column: PivotHeader | undefined) => string | null {
  const hrefs = new Map<string, string | null>();
  return (row, column) => {
    const key = `${row?.key ?? ''}\u001f${column?.key ?? ''}`;
    const known = hrefs.get(key);
    if (known !== undefined) return known;
    const href = pivotDrillDownHref(filters, timeframe, [row, column], options);
    hrefs.set(key, href);
    return href;
  };
}

/** What an export needs to say a pivot's headers and figures. */
export interface PivotExportLabels {
  corner: string;
  /** The closing line's name, and the closing column's. */
  totalRow: string;
  totalColumn: string;
  rowLabel: (header: PivotHeader) => string;
  columnLabel: (header: PivotHeader) => string;
  /** The heading of the share column beside a figure column, when shares are exported in their own columns. */
  shareLabel?: (columnLabel: string) => string;
}

/**
 * A pivot as export rows, every row header included (a folded subtotal still
 * exports its children), each indented by its depth: the headers line, the
 * body, and the totals line, each figure through `format`. With `share`, every
 * figure column, the totals column too, is followed by a column of its share.
 */
export function pivotExportRows<T>(
  pivot: PivotResult,
  labels: PivotExportLabels,
  format: (figure: PivotFigure | undefined) => T,
  share?: (figure: PivotFigure | undefined) => T,
): { headers: string[]; body: (string | T)[][]; total: (string | T)[] } {
  const columns = pivot.columns.headers;
  const figures = (figure: PivotFigure | undefined): T[] =>
    share ? [format(figure), share(figure)] : [format(figure)];
  const heading = (label: string): string[] =>
    share ? [label, labels.shareLabel ? labels.shareLabel(label) : label] : [label];
  const body = pivot.rows.headers.map((row) => [
    `${'\u00a0\u00a0'.repeat(row.depth)}${labels.rowLabel(row)}`,
    ...columns.flatMap((column) => figures(pivot.cells[row.key]?.[column.key])),
    ...figures(pivot.rowTotals[row.key]),
  ]);
  const total = [
    labels.totalRow,
    ...columns.flatMap((column) => figures(pivot.columnTotals[column.key])),
    ...figures(pivot.grandTotal ?? undefined),
  ];
  return {
    headers: [labels.corner, ...columns.flatMap((column) => heading(labels.columnLabel(column))), ...heading(labels.totalColumn)],
    body,
    total,
  };
}
