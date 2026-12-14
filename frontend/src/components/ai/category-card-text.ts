import { lineTreatmentText } from '@/components/ai/category-tax-line-card-text';
import type { useTranslations } from 'next-intl';
import type {
  AiActionType,
  CategoryTaxLinePreview,
  PendingActionPreviewRow,
} from '@/types/ai';

type AiTranslator = ReturnType<typeof useTranslations<'ai'>>;
type MessageKey = Parameters<AiTranslator>[0];

/**
 * What a category card reads: the card's messages (the Categories page's
 * field names and values are copied into `confirmAction.categoryFields`, so
 * the chat shell loads no second namespace) and
 * `useNumberFormat().formatPercentTrimmed`.
 */
export interface CategoryCardText {
  t: AiTranslator;
  formatPercent: (value: number) => string;
}

/** The category display fields both cards read (single preview and bulk row alike). */
type CategoryFields = Pick<
  PendingActionPreviewRow,
  | 'name'
  | 'previousName'
  | 'categoryParent'
  | 'previousCategoryParent'
  | 'categoryType'
  | 'previousCategoryType'
  | 'categoryDescription'
  | 'categoryColor'
  | 'categoryIcon'
  | 'categoryAutoSign'
  | 'categoryGroup'
  | 'categoryGroupInherited'
  | 'categorySubtreeRetyped'
  | 'categoryBudgetMark'
  | 'categoryBudgetMarkInherited'
  | 'categoryAbbreviation'
  | 'categoryTaxInclude'
  | 'categoryTaxTreatment'
  | 'categoryTaxPercentage'
  | 'categoryTaxLines'
  | 'addedCategoryTaxLines'
  | 'removedCategoryTaxLines'
  | 'categoryTaxToDescendants'
  | 'categoryUsageCount'
  | 'categoryReassignTo'
>;

/** The three `manage_categories` action types, one card each. */
export const CATEGORY_ACTION_TYPES = [
  'create_category',
  'update_category',
  'delete_category',
] as const satisfies readonly AiActionType[];

export type CategoryActionType = (typeof CATEGORY_ACTION_TYPES)[number];

export function isCategoryActionType(type: string | undefined): type is CategoryActionType {
  return (CATEGORY_ACTION_TYPES as readonly string[]).includes(type ?? '');
}

/** The single card's title for a category action. */
export function categoryCardTitle(type: CategoryActionType, t: AiTranslator): string {
  switch (type) {
    case 'create_category':
      return t('confirmAction.createCategoryTitle');
    case 'update_category':
      return t('confirmAction.updateCategoryTitle');
    case 'delete_category':
      return t('confirmAction.deleteCategoryTitle');
  }
}

/** The single card's message once a category action is applied. */
export function categoryCardDone(type: CategoryActionType, t: AiTranslator): string {
  switch (type) {
    case 'create_category':
      return t('confirmAction.createdCategory');
    case 'update_category':
      return t('confirmAction.updatedCategory');
    case 'delete_category':
      return t('confirmAction.deletedCategory');
  }
}

/** The bulk card's title for a batch of one category operation. */
export function categoryBulkTitle(type: CategoryActionType, t: AiTranslator): string {
  switch (type) {
    case 'create_category':
      return t('confirmAction.createCategoriesTitle');
    case 'update_category':
      return t('confirmAction.updateCategoriesTitle');
    case 'delete_category':
      return t('confirmAction.deleteCategoriesTitle');
  }
}

/** The bulk card's message once a batch is applied, with how many rows were. */
export function categoryBulkDone(type: CategoryActionType, count: number, t: AiTranslator): string {
  switch (type) {
    case 'create_category':
      return t('confirmAction.createdCategories', { count });
    case 'update_category':
      return t('confirmAction.updatedCategories', { count });
    case 'delete_category':
      return t('confirmAction.deletedCategories', { count });
  }
}

/**
 * A tax form line as a person reads it: "T1 General: 33099 Medical expenses
 * (copy 2)", with its own treatment when it carries one (issue #3047).
 */
function taxLineLabel(line: CategoryTaxLinePreview, text: CategoryCardText): string {
  const { t } = text;
  const label = line.line
    ? t('confirmAction.categoryTaxLine', { form: line.form, line: line.line })
    : line.form;
  const copied = line.copy ? t('confirmAction.categoryTaxLineCopy', { label, copy: line.copy }) : label;
  return line.treatment
    ? t('confirmAction.categoryTaxLineWithTreatment', {
        label: copied,
        treatment: lineTreatmentText(line.treatment, line.percentage, text),
      })
    : copied;
}

function typeLabel(type: 'income' | 'expense' | 'transfer', t: AiTranslator): string {
  if (type === 'income') return t('confirmAction.categoryFields.typeIncome');
  if (type === 'transfer') return t('confirmAction.categoryFields.typeTransfer');
  return t('confirmAction.categoryFields.typeExpense');
}

/**
 * The labelled rows of a category card. Only what the action sets is shown:
 * an edit that leaves the group alone must not read as clearing it, a clear
 * reads as the value the category then takes (its parent's group or mark),
 * and a deletion says where its records go. Field names and values are the
 * Categories page's own (`confirmAction.categoryFields`).
 */
export function categoryCardRows(
  type: CategoryActionType,
  p: CategoryFields,
  { t, formatPercent }: CategoryCardText,
): Array<{ label: string; value: string }> {
  const none = t('confirmAction.none');
  const field = (key: string) => t(`confirmAction.categoryFields.${key}` as MessageKey);
  const rows: Array<{ label: string; value: string }> = [];
  const push = (label: string, value: string) => rows.push({ label, value });
  const parent = (value: string | null | undefined) =>
    value ? value : t('confirmAction.categoryTopLevel');
  const onOff = (value: boolean) => field(value ? 'autoSignOn' : 'autoSignOff');
  const lines = (list: CategoryTaxLinePreview[]) =>
    list.map((line) => taxLineLabel(line, { t, formatPercent })).join('\n');

  if (p.previousName) push(t('confirmAction.categoryCurrentName'), p.previousName);
  push(
    p.previousName ? t('confirmAction.categoryNewName') : t('confirmAction.name'),
    p.name || none,
  );
  if (p.previousCategoryParent !== undefined)
    push(t('confirmAction.categoryCurrentParent'), parent(p.previousCategoryParent));
  if (p.categoryParent !== undefined && (p.categoryParent !== null || type !== 'create_category'))
    push(t('confirmAction.categoryParent'), parent(p.categoryParent));
  if (p.previousCategoryType !== undefined)
    push(t('confirmAction.categoryCurrentType'), typeLabel(p.previousCategoryType, t));
  if (p.categoryType !== undefined) push(field('typeLabel'), typeLabel(p.categoryType, t));
  if (p.categorySubtreeRetyped)
    push(
      t('confirmAction.categorySubcategories'),
      t('confirmAction.categorySubtreeRetyped', { count: p.categorySubtreeRetyped }),
    );
  if (p.categoryDescription !== undefined)
    push(t('confirmAction.description'), p.categoryDescription || none);
  if (p.categoryColor !== undefined) push(t('confirmAction.tagColor'), p.categoryColor || none);
  if (p.categoryIcon !== undefined) push(t('confirmAction.tagIcon'), p.categoryIcon || none);
  if (p.categoryAutoSign !== undefined)
    push(
      field('autoSignLabel'),
      p.categoryAutoSign === null ? field('autoSignInherit') : onOff(p.categoryAutoSign),
    );
  if (p.categoryGroup !== undefined)
    push(
      field('groupLabel'),
      p.categoryGroup ?? field(p.categoryGroupInherited ? 'markInherit' : 'groupPlaceholder'),
    );
  if (p.categoryBudgetMark !== undefined)
    push(
      field('markLabel'),
      p.categoryBudgetMark
        ? field(`marks.${p.categoryBudgetMark}`)
        : field(p.categoryBudgetMarkInherited ? 'markInherit' : 'markNone'),
    );
  if (p.categoryAbbreviation !== undefined)
    push(field('abbreviationLabel'), p.categoryAbbreviation || none);
  if (p.categoryTaxInclude !== undefined)
    push(field('taxIncludeLabel'), onOff(p.categoryTaxInclude));
  if (p.categoryTaxTreatment !== undefined)
    push(
      field('taxTreatmentLabel'),
      p.categoryTaxTreatment
        ? field(`taxTreatments.${p.categoryTaxTreatment}`)
        : field('taxTreatmentNone'),
    );
  if (p.categoryTaxPercentage !== undefined)
    push(
      field('taxPercentageLabel'),
      p.categoryTaxPercentage === null ? none : formatPercent(p.categoryTaxPercentage),
    );
  if (p.addedCategoryTaxLines?.length)
    push(t('confirmAction.categoryTaxLinesAdded'), lines(p.addedCategoryTaxLines));
  if (p.removedCategoryTaxLines?.length)
    push(t('confirmAction.categoryTaxLinesRemoved'), lines(p.removedCategoryTaxLines));
  if (p.categoryTaxLines !== undefined)
    push(
      field('taxLinesLegend'),
      p.categoryTaxLines.length > 0 ? lines(p.categoryTaxLines) : none,
    );
  if (p.categoryTaxToDescendants)
    push(t('confirmAction.categorySubcategories'), t('confirmAction.categoryTaxToDescendants'));
  if (type === 'delete_category' && p.categoryReassignTo !== undefined) {
    push(
      t('confirmAction.categoryRecordsMoved'),
      t('confirmAction.categoryRecordCount', { count: p.categoryUsageCount ?? 0 }),
    );
    push(
      t('confirmAction.categoryMovedTo'),
      p.categoryReassignTo ?? t('confirmAction.uncategorized'),
    );
  }
  return rows;
}

/** One bulk row's secondary line: each labelled row but the name, joined. */
export function categoryBulkSecondary(
  type: CategoryActionType,
  p: CategoryFields,
  text: CategoryCardText,
): string {
  const { t } = text;
  const nameLabel = p.previousName ? t('confirmAction.categoryNewName') : t('confirmAction.name');
  return categoryCardRows(type, p, text)
    .filter((row) => row.label !== nameLabel)
    .map((row) => `${row.label}: ${row.value.replace(/\n/g, ', ')}`)
    .join(' · ');
}
