'use client';

import { type CategoryType, categoryTypeOf } from '@/lib/category-type';
import { useState, useMemo, useCallback, memo } from 'react';
import { useTranslations } from 'next-intl';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useRouter } from 'next/navigation';
import { TagIcon } from '@heroicons/react/24/outline';
import { Category } from '@/types/category';
import { categoryTaxTreatments } from '@/lib/tax-line-categories';
import { CategoryGlyph } from '@/components/categories/CategoryGlyph';
import { DeleteCategoryDialog } from './DeleteCategoryDialog';
import { categoriesApi } from '@/lib/categories';
import toast from 'react-hot-toast';
import { createLogger } from '@/lib/logger';
import { getErrorMessage, getRecordInUseEntries, type RecordInUseEntry } from '@/lib/errors';
import { categoryInUseHref } from '@/lib/record-in-use-hrefs';
import { RecordInUseDialog } from '@/components/ui/RecordInUseDialog';
import { useTableDensity, type DensityLevel } from '@/hooks/useTableDensity';
import { useDensityPreference } from '@/store/densityStore';
import { HIGHLIGHT_FLASH, HIGHLIGHT_FLASH_CELL, useScrollIntoViewWhen } from '@/hooks/useHighlightTarget';
import { SortIcon } from '@/components/ui/SortIcon';
import { useLongPress, type LongPressRowHandlers } from '@/hooks/useLongPress';
import { RowActions } from '@/components/ui/row-actions/RowActions';
import { RowActionSheet } from '@/components/ui/row-actions/RowActionSheet';
import type { RowAction } from '@/components/ui/row-actions/rowAction';
import { DensityToggleBar } from '@/components/ui/DensityToggle';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/Button';
import { useIsMobile } from '@/hooks/useIsMobile';
import { CellLabel, SortableTh, Th } from '@/components/ui/Table';
import { ColumnChooserMenu, type ColumnChooserItem } from '@/components/ui/ColumnChooserMenu';
import { useHiddenColumns } from '@/hooks/useHiddenColumns';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import type { HideableColumn } from '@/lib/hidden-columns';

const logger = createLogger('CategoryList');

/**
 * Builds the standard row actions for a category. Shared by the desktop
 * `RowActions` cell and the mobile `RowActionSheet`.
 */
function buildCategoryActions(
  category: Category,
  labels: { edit: string; delete: string },
  handlers: { onEdit: (category: Category) => void; onDeleteClick: (category: Category) => void },
): RowAction[] {
  return [
    {
      key: 'edit',
      label: labels.edit,
      icon: 'edit',
      tone: 'primary',
      onClick: () => handlers.onEdit(category),
    },
    {
      key: 'delete',
      label: labels.delete,
      icon: 'delete',
      tone: 'delete',
      destructive: true,
      onClick: () => handlers.onDeleteClick(category),
      hidden: category.isSystem,
    },
  ];
}

export type { DensityLevel } from '@/hooks/useTableDensity';

export type SortField = 'name' | 'type' | 'count' | 'group' | 'tax';
export type SortDirection = 'asc' | 'desc';

/**
 * Every field this list sorts by, in the tier header's order. The phone's slim
 * control header renders all of them: the chosen field is persisted
 * (`monize-categories-sort-field`, on the Categories page) and Type and Count
 * are hidden at phone width in the tier table, so a header offering fewer
 * would strand a phone on a sort order it can neither see nor undo. A `Record`
 * keyed by the union, so a fourth sort field is a type error until it is given
 * a position here.
 *
 * Sorting orders SIBLINGS: the list is a parent/child tree, so each level is
 * sorted within its parent and a subcategory never leaves the parent it
 * belongs to.
 */
const SORT_FIELD_ORDER: Record<SortField, number> = {
  name: 0,
  type: 1,
  count: 2,
  group: 3,
  tax: 4,
};

/** What the Tax column shows, as a sortable key: each treatment, then percentage. */
function taxSortKey(category: Category): string {
  return categoryTaxTreatments(category)
    .map(({ taxTreatment, taxPercentage }) => `${taxTreatment} ${String(taxPercentage ?? 0).padStart(8, '0')}`)
    .join(' ');
}

const TYPE_SORT_ORDER: Record<CategoryType, number> = { income: 0, expense: 1, transfer: 2 };

const SORT_FIELDS: readonly SortField[] = (
  Object.keys(SORT_FIELD_ORDER) as SortField[]
).sort((a, b) => SORT_FIELD_ORDER[a] - SORT_FIELD_ORDER[b]);

/** How the list files its rows: one tree, or one tree per category group. */
export type CategoryGroupBy = 'none' | 'group';
const GROUP_BY_VALUES: readonly CategoryGroupBy[] = ['none', 'group'];
const GROUP_BY_STORAGE_KEY = 'monize-categories-group-by';

type CategoryColumn = HideableColumn<'categories'>;

/** A list entry: a section header of the group-by view, or a category row. */
type ListItem =
  | { kind: 'header'; key: string; name: string | null; count: number }
  | { kind: 'row'; category: Category & { _level: number }; index: number };

const TYPE_PILL_CLASS: Record<CategoryType, string> = {
  income: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  expense: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
  transfer: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
};

/** The Income/Expense/Transfer pill, in both layouts. */
function CategoryTypePill({ category, density }: { category: Category; density: DensityLevel }) {
  const t = useTranslations('categories');
  const type = categoryTypeOf(category);
  return (
    <span
      className={`inline-flex text-xs leading-5 font-semibold rounded-full ${TYPE_PILL_CLASS[type]} ${
        density === 'dense' ? 'px-1.5 py-0.5' : 'px-2 py-1'
      }`}
    >
      {type === 'income'
        ? t('list.badgeIncome')
        : type === 'transfer'
          ? t('list.badgeTransfer')
          : t('list.badgeExpense')}
    </span>
  );
}

/**
 * The group a category is filed under. Its own is plain text; one inherited
 * from an ancestor is muted and italic, with a screen-reader note, so the two
 * read apart without relying on style alone.
 */
function CategoryGroupCell({ category }: { category: Category }) {
  const t = useTranslations('categories');
  const name = category.effectiveCategoryGroupName;
  if (!name) return null;
  const inherited = !category.categoryGroupId;
  if (!inherited) return <span className="text-gray-600 dark:text-gray-400">{name}</span>;
  return (
    <span
      className="italic text-gray-400 dark:text-gray-500"
      title={t('list.groupInheritedHint')}
    >
      {name}
      <span className="sr-only"> {t('list.groupInheritedSr')}</span>
    </span>
  );
}

/**
 * The short tax treatments, such as "Deductible 50%": one per treatment the
 * category's tax form lines carry (issue #3047), or its own while it is on
 * none. Nothing for a category left off the tax reports, whatever settings
 * it still holds.
 */
function CategoryTaxCell({ category }: { category: Category }) {
  const t = useTranslations('categories');
  const { formatPercentTrimmed } = useNumberFormat();
  const treatments = categoryTaxTreatments(category);
  if (treatments.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-x-3">
      {treatments.map(({ taxTreatment, taxPercentage }) => (
        <span key={`${taxTreatment}|${taxPercentage ?? ''}`}>
          {taxPercentage != null && (taxTreatment === 'DEDUCTIBLE' || taxTreatment === 'CREDIT')
            ? t(`list.taxTreatmentPercent.${taxTreatment}`, { percent: formatPercentTrimmed(Number(taxPercentage)) })
            : t(`list.taxTreatment.${taxTreatment}`)}
        </span>
      ))}
    </span>
  );
}

interface CategoryRowProps {
  category: Category & { _level?: number };
  density: DensityLevel;
  cellPadding: string;
  onEdit: (category: Category) => void;
  onDeleteClick: (category: Category) => void;
  onViewTransactions: (category: Category) => void;
  index: number;
  getRowHandlers: (category: Category) => LongPressRowHandlers;
  isHighlighted?: boolean;
  /**
   * Render the row as a wrapped card instead of the tier table's cells. The
   * list sets it for phones at Normal density only (on a phone the density
   * toggle picks the layout); every other width and density renders the tier
   * row, unchanged. The card carries every value the tier row shows (name,
   * system marker, type, count, description), indented by its tree level;
   * only the Actions column is left out, because Edit and Delete are what the
   * long-press (and right-click) sheet these same row handlers open carries.
   */
  wrapped?: boolean;
  /** The hidden columns (`useHiddenColumns('categories').hidden`); a column in it is not drawn. */
  hidden: ReadonlySet<CategoryColumn>;
}

const CategoryRow = memo(function CategoryRow({
  category,
  density,
  cellPadding,
  onEdit,
  onDeleteClick,
  onViewTransactions,
  index,
  getRowHandlers,
  isHighlighted,
  wrapped = false,
  hidden,
}: CategoryRowProps) {
  const isVisible = (id: CategoryColumn) => !hidden.has(id);
  const { formatNumber } = useNumberFormat();
  const t = useTranslations('categories');
  const tc = useTranslations('common');
  const rowRef = useScrollIntoViewWhen<HTMLTableRowElement>(!!isHighlighted);

  const actions = useMemo(
    () => buildCategoryActions(
      category,
      { edit: tc('actions.edit'), delete: tc('actions.delete') },
      { onEdit, onDeleteClick },
    ),
    [category, tc, onEdit, onDeleteClick],
  );

  // Dense rows drop to the bare colour dot: an icon at that row height is
  // noise rather than a cue.
  const glyphIcon =
    density === 'dense' ? null : (category.effectiveIcon ?? category.icon);

  const nameCell = (
    <>
      <CategoryGlyph
        icon={glyphIcon}
        color={category.effectiveColor}
        inherited={!category.color && !category.icon}
        size={glyphIcon ? 16 : density === 'dense' ? 8 : 12}
        title={
          !category.color && category.effectiveColor
            ? t('list.inheritedColorTitle')
            : undefined
        }
        className="mr-2"
      />
      <button
        onClick={(e) => { e.stopPropagation(); onViewTransactions(category); }}
        className={`text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 hover:underline text-left${wrapped ? ' min-w-0 break-words' : ''}`}
        title={t('list.viewTransactionsTitle')}
      >
        {category.name}
      </button>
      {category.isSystem && density !== 'dense' && (
        <span className="ml-2 text-xs text-gray-400 dark:text-gray-500">{t('list.systemBadge')}</span>
      )}
    </>
  );

  // Phone + Normal density: one wrapped card per row instead of the tier
  // table's cells (see the `wrapped` prop). The glyph, name, pill and count
  // are the same nodes the tier branch renders, so the two layouts cannot
  // disagree about a category.
  if (wrapped) {
    return (
      <tr
        ref={rowRef}
        className={`ui-list-row hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer select-none bg-white dark:bg-gray-900 ${isHighlighted ? HIGHLIGHT_FLASH : ''}`}
        data-level={category._level || 0}
        {...getRowHandlers(category)}
      >
        <td className="p-0">
          <div className={cellPadding}>
            {/* The tree level indents the whole card, so a subcategory still
                reads as belonging to the parent above it. */}
            <div
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 items-start"
              style={{ paddingLeft: `${(category._level || 0) * 1}rem` }}
            >
              <div className="min-w-0 flex items-center">{nameCell}</div>
              <div className="text-right whitespace-nowrap">
                <CellLabel>{t('list.colCount')}</CellLabel>
                <div className="text-sm text-gray-600 dark:text-gray-400">
                  {formatNumber(category.usageCount ?? category.transactionCount ?? 0, 0)}
                </div>
              </div>
              <div className="col-span-2 flex items-start gap-3 min-w-0">
                <CategoryTypePill category={category} density={density} />
                {category.description && (
                  <div className="min-w-0 text-sm text-gray-500 dark:text-gray-400 break-words">
                    {category.description}
                  </div>
                )}
              </div>
              {((isVisible('group') && category.effectiveCategoryGroupName) ||
                (isVisible('tax') && categoryTaxTreatments(category).length > 0)) && (
                <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {isVisible('group') && category.effectiveCategoryGroupName && (
                    <div>
                      <CellLabel>{t('list.colGroup')}</CellLabel>
                      <CategoryGroupCell category={category} />
                    </div>
                  )}
                  {isVisible('tax') && categoryTaxTreatments(category).length > 0 && (
                    <div>
                      <CellLabel>{t('list.colTax')}</CellLabel>
                      <span className="text-gray-600 dark:text-gray-400">
                        <CategoryTaxCell category={category} />
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr
      ref={rowRef}
      className={`ui-list-row group hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer select-none ${density !== 'normal' && index % 2 === 1 ? 'bg-gray-50 dark:bg-table-stripe-dark' : 'bg-white dark:bg-gray-900'} ${isHighlighted ? HIGHLIGHT_FLASH : ''}`}
      data-level={category._level || 0}
        {...getRowHandlers(category)}
    >
      <td className={`${cellPadding} whitespace-nowrap`}>
        <div
          className="flex items-center"
          style={{ paddingLeft: `${(category._level || 0) * (density === 'dense' ? 0.75 : 1.5)}rem` }}
        >
          {nameCell}
        </div>
      </td>
      <td className={`${cellPadding} whitespace-nowrap hidden sm:table-cell`}>
        <CategoryTypePill category={category} density={density} />
      </td>
      <td className={`${cellPadding} whitespace-nowrap text-right text-sm text-gray-600 dark:text-gray-400 hidden md:table-cell`}>
        {formatNumber(category.usageCount ?? category.transactionCount ?? 0, 0)}
      </td>
      {isVisible('group') && (
        <td className={`${cellPadding} whitespace-nowrap text-sm hidden md:table-cell`}>
          <CategoryGroupCell category={category} />
        </td>
      )}
      {isVisible('tax') && (
        <td className={`${cellPadding} whitespace-nowrap text-sm text-gray-600 dark:text-gray-400 hidden lg:table-cell`}>
          <CategoryTaxCell category={category} />
        </td>
      )}
      {density === 'normal' && (
        <td className={`${cellPadding}`}>
          <div className="text-sm text-gray-500 dark:text-gray-400 max-w-xs truncate">
            {category.description || '-'}
          </div>
        </td>
      )}
      <td className={`${cellPadding} whitespace-nowrap text-right text-sm font-medium hidden min-[480px]:table-cell sticky right-0 ${density !== 'normal' && index % 2 === 1 ? 'bg-gray-50 dark:bg-table-stripe-dark' : 'bg-white dark:bg-gray-900'} group-hover:bg-gray-100 dark:group-hover:bg-gray-800 ${isHighlighted ? HIGHLIGHT_FLASH_CELL : ''}`}>
        <RowActions actions={actions} density={density} />
      </td>
    </tr>
  );
});

interface CategoryListProps {
  categories: Category[];
  onEdit: (category: Category) => void;
  onRefresh: () => void;
  onDelete?: (categoryId: string) => void;
  sortField?: SortField;
  sortDirection?: SortDirection;
  onSort?: (field: SortField) => void;
  /** Category id to flash/scroll to (e.g. arriving from a deep link). */
  highlightId?: string | null;
  /**
   * Why an empty list is empty: true when the user's search or type filter
   * hides every category, false when there are no categories at all. The
   * second is the first-run state, which offers the default set and a create.
   */
  isFiltered?: boolean;
  /** Opens the create dialog from the first-run empty state. */
  onCreate?: () => void;
  /** Opens the import-defaults dialog from the first-run empty state. */
  onImportDefaults?: () => void;
  /** An import of the default set is running. */
  isImporting?: boolean;
}

export function CategoryList({
  categories,
  onEdit,
  onRefresh,
  onDelete,
  sortField: propSortField,
  sortDirection: propSortDirection,
  onSort,
  highlightId,
  isFiltered = false,
  onCreate,
  onImportDefaults,
  isImporting = false,
}: CategoryListProps) {
  const t = useTranslations('categories');
  const tc = useTranslations('common');
  const router = useRouter();
  const [deleteCategory, setDeleteCategory] = useState<Category | null>(null);
  const [inUse, setInUse] = useState<{ category: Category; entries: RecordInUseEntry[] } | null>(null);
  const [actionSheet, setActionSheet] = useState<{ open: boolean; category: Category | null }>({ open: false, category: null });
  const { density } = useDensityPreference('categories');
  const [localSortField, setLocalSortField] = useState<SortField>('name');
  const [localSortDirection, setLocalSortDirection] = useState<SortDirection>('asc');

  // Use prop sort state if provided (controlled), otherwise use local state
  const sortField = propSortField ?? localSortField;
  const sortDirection = propSortDirection ?? localSortDirection;


  const [storedGroupBy, setGroupBy] = useLocalStorage<CategoryGroupBy>(GROUP_BY_STORAGE_KEY, 'none');
  const groupBy: CategoryGroupBy = GROUP_BY_VALUES.includes(storedGroupBy) ? storedGroupBy : 'none';
  const { hidden: hiddenColumns, isVisible, hide, show, showAll, hideable } = useHiddenColumns('categories');
  const columnItems = useMemo<ColumnChooserItem<CategoryColumn>[]>(
    () =>
      hideable.map((id) => ({
        id,
        label: id === 'group' ? t('list.colGroup') : t('list.colTax'),
      })),
    [hideable, t],
  );

  const { cellPadding, headerPadding } = useTableDensity(density);
  // On a phone, density picks the LAYOUT rather than only the row height: at
  // Normal each category is a wrapped card carrying the type and count this
  // table hides below `sm`/`md`; Compact and Dense keep the tier table.
  const isMobile = useIsMobile();
  const wrapped = isMobile && density === 'normal';

  // One label per sortable column, read by both headers.
  const sortFieldLabels: Record<SortField, string> = {
    name: t('list.colName'),
    type: t('list.colType'),
    count: t('list.colCount'),
    group: t('list.colGroup'),
    tax: t('list.colTax'),
  };

  const handleSort = useCallback((field: SortField) => {
    if (onSort) {
      onSort(field);
    } else {
      if (localSortField === field) {
        setLocalSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      } else {
        setLocalSortField(field);
        setLocalSortDirection(field === 'count' ? 'desc' : 'asc');
      }
    }
  }, [onSort, localSortField]);
  const sortProps = { sortField, sortDirection, onSort: handleSort };

  const handleViewTransactions = useCallback((category: Category) => {
    router.push(`/transactions?categoryId=${category.id}`);
  }, [router]);

  const handleDeleteClick = useCallback((category: Category) => {
    if (category.isSystem) {
      toast.error(t('toasts.cannotDeleteSystem'));
      return;
    }
    setDeleteCategory(category);
  }, [t]);

  // A row click opens the category's detail page, matching the payees,
  // accounts and securities lists; Edit stays on the row actions and the
  // long-press sheet.
  const { getRowHandlers } = useLongPress<Category>({
    onLongPress: (category) => setActionSheet({ open: true, category }),
    onClick: (category) => router.push(`/categories/${category.id}`),
  });

  const handleConfirmDelete = async (reassignToCategoryId?: string | null) => {
    if (!deleteCategory) return;

    try {
      // One request: the server moves the rows and deletes in one transaction,
      // so a refusal leaves everything where it was.
      await categoriesApi.delete(deleteCategory.id, reassignToCategoryId);
      toast.success(t('toasts.deleted'));
      if (onDelete) {
        onDelete(deleteCategory.id);
      }
      // A reassign changed the target's count too, which dropping the row
      // does not show.
      if (!onDelete || reassignToCategoryId !== undefined) {
        onRefresh();
      }
    } catch (error) {
      const entries = getRecordInUseEntries(error);
      if (entries) {
        setInUse({ category: deleteCategory, entries });
      } else {
        toast.error(getErrorMessage(error, t('toasts.deleteFailed')));
        logger.error(error);
      }
    } finally {
      setDeleteCategory(null);
    }
  };

  // Sorting function for categories
  const sortCategories = useCallback((cats: Category[]) => {
    return [...cats].sort((a, b) => {
      let comparison = 0;
      if (sortField === 'group' || sortField === 'tax') {
        // A row with no value files last whichever way the column runs.
        const ka = sortField === 'group' ? (a.effectiveCategoryGroupName ?? '') : taxSortKey(a);
        const kb = sortField === 'group' ? (b.effectiveCategoryGroupName ?? '') : taxSortKey(b);
        if (!ka || !kb) return ka === kb ? 0 : ka ? -1 : 1;
        comparison = ka.localeCompare(kb, undefined, { numeric: true });
      } else if (sortField === 'name') {
        comparison = a.name.localeCompare(b.name);
      } else if (sortField === 'type') {
        // Income, then Expense, then Transfer when ascending
        comparison = TYPE_SORT_ORDER[categoryTypeOf(a)] - TYPE_SORT_ORDER[categoryTypeOf(b)];
      } else if (sortField === 'count') {
        comparison = (a.usageCount ?? a.transactionCount ?? 0) - (b.usageCount ?? b.transactionCount ?? 0);
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
  }, [sortField, sortDirection]);

  // The rows as trees, sorted among siblings. A category whose parent is not
  // in `list` (a filter or a group section dropped it) starts a tree of its
  // own, so it never vanishes for want of its parent.
  const buildTrees = useCallback(
    (list: Category[]): (Category & { _level: number })[] => {
      const ids = new Set(list.map((c) => c.id));
      const byParent = new Map<string | null, Category[]>();
      for (const c of list) {
        const key = c.parentId && ids.has(c.parentId) ? c.parentId : null;
        byParent.set(key, [...(byParent.get(key) ?? []), c]);
      }
      const walk = (parentId: string | null, level: number): (Category & { _level: number })[] =>
        sortCategories(byParent.get(parentId) ?? []).flatMap((category) => [
          { ...category, _level: level },
          ...walk(category.id, level + 1),
        ]);
      return walk(null, 0);
    },
    [sortCategories],
  );

  // One tree, or (grouped) one section per effective category group in name
  // order and a final "No group" one.
  const items = useMemo<ListItem[]>(() => {
    // `index` counts rows only, so the striping skips the section headers.
    let next = 0;
    const row = (category: Category & { _level: number }): ListItem => ({
      kind: 'row',
      category,
      index: next++,
    });
    if (groupBy !== 'group') return buildTrees(categories).map(row);
    const sections = new Map<string | null, { name: string | null; members: Category[] }>();
    for (const c of categories) {
      const id = c.effectiveCategoryGroupId ?? null;
      const section = sections.get(id) ?? { name: id ? (c.effectiveCategoryGroupName ?? '') : null, members: [] };
      section.members.push(c);
      sections.set(id, section);
    }
    const ordered = [...sections.entries()].sort(([ida, a], [idb, b]) =>
      ida === null ? 1 : idb === null ? -1 : (a.name ?? '').localeCompare(b.name ?? ''),
    );
    return ordered.flatMap(([id, section]) => [
      { kind: 'header', key: id ?? 'none', name: section.name, count: section.members.length } as ListItem,
      ...buildTrees(section.members).map(row),
    ]);
  }, [categories, groupBy, buildTrees]);

  // The columns a tier row draws (CSS hides some below a breakpoint, which
  // only makes a header span wider than it needs to).
  const colSpan = wrapped
    ? 1
    : 4 + (isVisible('group') ? 1 : 0) + (isVisible('tax') ? 1 : 0) + (density === 'normal' ? 1 : 0);

  if (categories.length === 0) {
    const icon = <TagIcon />;
    if (isFiltered) {
      return (
        <EmptyState
          icon={icon}
          title={t('list.emptyHeading')}
          description={t('list.emptyDescription')}
        />
      );
    }
    return (
      <EmptyState
        icon={icon}
        title={t('empty.heading')}
        description={
          <>
            <p className="max-w-md mx-auto">{t('empty.description')}</p>
            <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">{t('empty.hint')}</p>
          </>
        }
        action={
          (onImportDefaults || onCreate) && (
            <div className="flex flex-col sm:flex-row justify-center gap-3">
              {onImportDefaults && (
                <Button onClick={onImportDefaults} isLoading={isImporting} disabled={isImporting}>
                  {t('empty.importButton')}
                </Button>
              )}
              {onCreate && (
                <Button variant="outline" onClick={onCreate} disabled={isImporting}>
                  {t('empty.createButton')}
                </Button>
              )}
            </div>
          )
        }
        help="categories"
      />
    );
  }

  return (
    <div>
      {/* Density toggle */}
      <DensityToggleBar
        view="categories"
        start={
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label={t('list.groupByLabel')} className={SEGMENTED_GROUP_CLASS}>
              {GROUP_BY_VALUES.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setGroupBy(option)}
                  aria-pressed={groupBy === option}
                  className={segmentClass(groupBy === option)}
                >
                  {option === 'group' ? t('list.groupByGroup') : t('list.groupByNone')}
                </button>
              ))}
            </div>
            <ColumnChooserMenu
              columns={columnItems}
              hidden={hiddenColumns}
              onHide={hide}
              onShow={show}
              onShowAll={showAll}
            />
          </div>
        }
      />
      <div className="overflow-x-auto">
        <table className="ui-table ui-list-ledger ui-list-categories min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          {/* On a phone the wrapped card labels its own values, so the column
              header is dropped, but its sort controls are not: a slim header
              carries every sort field as a button, and no column label of its
              own, because the one card cell holds every column at once. */}
          <thead className="bg-gray-50 dark:bg-gray-800">
            {wrapped ? (
            <tr>
              {/* Always sorted by something, and the buttons name every member
                  of `SortField`, so announcing the direction is honest. */}
              <th
                className={`${headerPadding} text-left`}
                aria-sort={sortDirection === 'asc' ? 'ascending' : 'descending'}
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  {SORT_FIELDS.map((field) => (
                    <button
                      key={field}
                      type="button"
                      onClick={() => handleSort(field)}
                      className="flex items-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider rounded focus-visible:outline-2 focus-visible:outline-blue-500"
                    >
                      {sortFieldLabels[field]}
                      <SortIcon field={field} sortField={sortField} sortDirection={sortDirection} />
                    </button>
                  ))}
                </div>
              </th>
            </tr>
            ) : (
            <tr>
              <SortableTh {...sortProps} field="name" className={headerPadding}>
                {sortFieldLabels.name}
              </SortableTh>
              <SortableTh {...sortProps} field="type" className={`${headerPadding} hidden sm:table-cell`}>
                {sortFieldLabels.type}
              </SortableTh>
              <SortableTh {...sortProps} field="count" align="right" className={`${headerPadding} hidden md:table-cell`}>
                {sortFieldLabels.count}
              </SortableTh>
              {isVisible('group') && (
                <SortableTh {...sortProps} field="group" className={`${headerPadding} hidden md:table-cell`}>
                  {sortFieldLabels.group}
                </SortableTh>
              )}
              {isVisible('tax') && (
                <SortableTh {...sortProps} field="tax" className={`${headerPadding} hidden lg:table-cell`}>
                  {sortFieldLabels.tax}
                </SortableTh>
              )}
              {density === 'normal' && (
                <Th className={headerPadding}>{t('list.colDescription')}</Th>
              )}
              <Th align="right" className={`${headerPadding} hidden min-[480px]:table-cell sticky right-0 bg-gray-50 dark:bg-gray-800`}>
                {t('list.colActions')}
              </Th>
            </tr>
            )}
          </thead>
          <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
            {items.map((item) => {
              if (item.kind === 'header') {
                return (
                  <tr key={`group-${item.key}`} className="bg-gray-100 dark:bg-gray-800">
                    <th
                      scope="colgroup"
                      colSpan={colSpan}
                      className={`${cellPadding} text-left text-sm font-semibold text-gray-700 dark:text-gray-200`}
                    >
                      {item.name ?? t('list.noGroup')}
                      <span className="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">
                        {t('list.groupSectionCount', { count: item.count })}
                      </span>
                    </th>
                  </tr>
                );
              }
              const { category, index } = item;
              return (
              <CategoryRow
                key={category.id}
                category={category}
                density={density}
                cellPadding={cellPadding}
                onEdit={onEdit}
                onDeleteClick={handleDeleteClick}
                onViewTransactions={handleViewTransactions}
                index={index}
                getRowHandlers={getRowHandlers}
                isHighlighted={!!highlightId && category.id === highlightId}
                wrapped={wrapped}
                hidden={hiddenColumns}
              />
              );
            })}
          </tbody>
        </table>
      </div>

      <DeleteCategoryDialog
        isOpen={deleteCategory !== null}
        category={deleteCategory}
        categories={categories}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteCategory(null)}
      />

      <RecordInUseDialog
        inUse={inUse && { name: inUse.category.name, entries: inUse.entries }}
        hrefFor={(entry) => (inUse ? categoryInUseHref(inUse.category.id, entry) : undefined)}
        onClose={() => setInUse(null)}
      />

      <RowActionSheet
        isOpen={actionSheet.open}
        title={actionSheet.category?.name ?? ''}
        actions={actionSheet.category
          ? buildCategoryActions(
              actionSheet.category,
              { edit: tc('actions.edit'), delete: tc('actions.delete') },
              { onEdit, onDeleteClick: handleDeleteClick },
            )
          : []}
        onClose={() => setActionSheet({ open: false, category: null })}
      />
    </div>
  );
}
