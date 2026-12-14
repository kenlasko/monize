import type { PendingActionPreview } from '@/types/ai';
import {
  isTaxFormActionType,
  taxFormCardDone,
  taxFormCardRows,
  taxFormCardTitle,
} from '@/components/ai/tax-form-card-text';
import {
  type CategoryCardText,
  categoryCardDone,
  categoryCardRows,
  categoryCardTitle,
  isCategoryActionType,
} from '@/components/ai/category-card-text';
import { categoryTaxLineCardRows } from '@/components/ai/category-tax-line-card-text';

/** What the single confirmation card shows for a tax form or category action. */
export interface ReferenceDataCard {
  title: string;
  rows: Array<{ label: string; value: string }>;
  done: string;
  /** Where the applied change is seen; null after a deletion. */
  viewLink: { href: string; label: string } | null;
}

/**
 * The single card's title, rows, success message and link for the reference
 * data the assistant manages beside the ledger (`manage_tax_forms`,
 * `manage_categories`, `manage_category_tax_lines`), or null for any other
 * action type. `highlightHref`
 * deep-links to the written record where its page supports it.
 */
export function referenceDataCard(
  type: string,
  preview: PendingActionPreview,
  text: CategoryCardText,
  highlightHref: (base: string) => string,
): ReferenceDataCard | null {
  const { t } = text;
  if (isTaxFormActionType(type)) {
    return {
      title: taxFormCardTitle(type, t),
      rows: taxFormCardRows(type, preview, t),
      done: taxFormCardDone(type, t),
      viewLink: type.startsWith('delete_')
        ? null
        : { href: '/taxes/forms', label: t('confirmAction.viewTaxForms') },
    };
  }
  if (isCategoryActionType(type)) {
    return {
      title: categoryCardTitle(type, t),
      rows: categoryCardRows(type, preview, text),
      done: categoryCardDone(type, t),
      viewLink:
        type === 'delete_category'
          ? null
          : { href: highlightHref('/categories'), label: t('confirmAction.viewCategories') },
    };
  }
  if (type === 'update_category_tax_lines') {
    // A category's tax form line and the tags it requires (issue #3021).
    return {
      title: t('confirmAction.categoryTaxLinesTitle'),
      rows: categoryTaxLineCardRows(preview, text),
      done: t('confirmAction.categoryTaxLinesDone'),
      viewLink: { href: highlightHref('/categories'), label: t('confirmAction.viewCategories') },
    };
  }
  return null;
}
