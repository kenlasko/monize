import type { useTranslations } from 'next-intl';
import type { PendingActionPreviewRow } from '@/types/ai';
import type { TaxTreatment } from '@/types/category';
import { treatmentTakesPercentage } from '@/lib/category-tax';

type AiTranslator = ReturnType<typeof useTranslations<'ai'>>;

interface CardText {
  t: AiTranslator;
  /** `useNumberFormat().formatPercentTrimmed`. */
  formatPercent: (value: number) => string;
}

/**
 * A line's treatment as a person reads it, "Deductible (50%)", or that it
 * follows the category's own (issue #3047).
 */
export function lineTreatmentText(
  treatment: TaxTreatment | null | undefined,
  percentage: number | null | undefined,
  { t, formatPercent }: CardText,
): string {
  if (!treatment) return t('confirmAction.categoryTaxLineTreatmentFollows');
  const label = t(`confirmAction.categoryFields.taxTreatments.${treatment}`);
  return percentage != null && treatmentTakesPercentage(treatment)
    ? t('confirmAction.categoryTaxLineTreatmentPercent', { treatment: label, percent: formatPercent(percentage) })
    : label;
}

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
  | 'lineTaxTreatment'
  | 'lineTaxPercentage'
  | 'previousLineTaxTreatment'
  | 'previousLineTaxPercentage'
  | 'payeeMode'
  | 'payeeNames'
  | 'previousPayeeMode'
  | 'previousPayeeNames'
>;

/**
 * The labelled rows of a `manage_category_tax_lines` card: the category, what
 * happens to its link (added, edited or removed), the line, the tags it
 * requires, the payees it counts (issue #3044) and its treatment (issue
 * #3047). An edit shows a copy, tags, payees or a treatment only when it
 * changes them, beside what they are now.
 */
export function categoryTaxLineCardRows(
  p: CategoryTaxLineFields,
  text: CardText,
): Array<{ label: string; value: string }> {
  const { t } = text;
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
  if (p.previousLineTaxTreatment !== undefined)
    rows.push({
      label: t('confirmAction.categoryTaxLineCurrentTreatment'),
      value: lineTreatmentText(p.previousLineTaxTreatment, p.previousLineTaxPercentage, text),
    });
  if (op !== 'remove' && p.lineTaxTreatment !== undefined)
    rows.push({
      label: t('confirmAction.categoryTaxLineTreatment'),
      value: lineTreatmentText(p.lineTaxTreatment, p.lineTaxPercentage, text),
    });
  const payees = (mode: PendingActionPreviewRow['payeeMode'], names: string[] | undefined) =>
    mode === 'only' || mode === 'except'
      ? t(`confirmAction.categoryTaxLinePayeeRule.${mode}`, { payees: (names ?? []).join(', ') })
      : t('confirmAction.categoryTaxLineAnyPayee');
  if (p.previousPayeeMode !== undefined)
    rows.push({
      label: t('confirmAction.categoryTaxLineCurrentPayees'),
      value: payees(p.previousPayeeMode, p.previousPayeeNames),
    });
  if (op !== 'remove' && (p.payeeMode !== undefined || p.previousPayeeMode !== undefined))
    rows.push({ label: t('confirmAction.categoryTaxLinePayees'), value: payees(p.payeeMode, p.payeeNames) });
  return rows;
}
