import type { useTranslations } from 'next-intl';
import type { PendingActionPreviewRow } from '@/types/ai';

type AiTranslator = ReturnType<typeof useTranslations<'ai'>>;

/** The display fields an `update_category_tax_lines` card reads (issue #3021). */
type CategoryTaxLineFields = Pick<
  PendingActionPreviewRow,
  | 'name'
  | 'categoryTaxLineOp'
  | 'taxFormName'
  | 'taxLineLabel'
  | 'taxFormCopy'
  | 'previousTaxFormCopy'
  | 'requiredTagNames'
  | 'previousRequiredTagNames'
>;

/**
 * The labelled rows of a `manage_category_tax_lines` card: the category, what
 * happens to its link (added, edited or removed), the line, and the tags it
 * requires. An edit shows a copy or tags only when it changes them, beside
 * what they are now.
 */
export function categoryTaxLineCardRows(
  p: CategoryTaxLineFields,
  t: AiTranslator,
): Array<{ label: string; value: string }> {
  const none = t('confirmAction.none');
  const tags = (names: string[] | undefined) =>
    names && names.length > 0 ? names.join(', ') : t('confirmAction.categoryTaxLineAnyTransaction');
  const op = p.categoryTaxLineOp ?? 'update';
  const line = p.taxLineLabel ? `${p.taxFormName ?? ''} ${p.taxLineLabel}` : (p.taxFormName ?? none);
  const rows: Array<{ label: string; value: string }> = [
    { label: t('confirmAction.category'), value: p.name || none },
    { label: t('confirmAction.categoryTaxLineChange'), value: t(`confirmAction.categoryTaxLineOp.${op}`) },
    { label: t('confirmAction.taxFormLine'), value: line },
  ];
  if (p.previousTaxFormCopy !== undefined)
    rows.push({ label: t('confirmAction.categoryTaxLineCurrentCopy'), value: p.previousTaxFormCopy || none });
  if (p.taxFormCopy || p.previousTaxFormCopy !== undefined)
    rows.push({ label: t('confirmAction.categoryTaxLineCopyLabel'), value: p.taxFormCopy || none });
  if (p.previousRequiredTagNames !== undefined)
    rows.push({
      label: t('confirmAction.categoryTaxLineCurrentTags'),
      value: tags(p.previousRequiredTagNames),
    });
  if (op !== 'remove')
    rows.push({ label: t('confirmAction.categoryTaxLineTags'), value: tags(p.requiredTagNames) });
  return rows;
}
