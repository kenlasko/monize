import type { useTranslations } from 'next-intl';
import type { AiActionType, PendingActionPreviewRow } from '@/types/ai';

type AiTranslator = ReturnType<typeof useTranslations<'ai'>>;

/** The tax form display fields both cards read (single preview and bulk row alike). */
type TaxFormFields = Pick<
  PendingActionPreviewRow,
  | 'name'
  | 'previousName'
  | 'taxFormName'
  | 'taxLineNumber'
  | 'previousTaxLineNumber'
  | 'taxFormDescription'
  | 'taxFormJurisdiction'
  | 'taxFormLines'
  | 'taxFormLineCount'
  | 'taxFormCategoryCount'
  | 'taxFormRetirementKindCount'
>;

/** The six `manage_tax_forms` action types, one card each. */
export const TAX_FORM_ACTION_TYPES = [
  'create_tax_form',
  'update_tax_form',
  'delete_tax_form',
  'create_tax_form_line',
  'update_tax_form_line',
  'delete_tax_form_line',
] as const satisfies readonly AiActionType[];

export type TaxFormActionType = (typeof TAX_FORM_ACTION_TYPES)[number];

export function isTaxFormActionType(type: string | undefined): type is TaxFormActionType {
  return (TAX_FORM_ACTION_TYPES as readonly string[]).includes(type ?? '');
}

/** The single card's title for a tax form action. */
export function taxFormCardTitle(type: TaxFormActionType, t: AiTranslator): string {
  switch (type) {
    case 'create_tax_form':
      return t('confirmAction.createTaxFormTitle');
    case 'update_tax_form':
      return t('confirmAction.updateTaxFormTitle');
    case 'delete_tax_form':
      return t('confirmAction.deleteTaxFormTitle');
    case 'create_tax_form_line':
      return t('confirmAction.createTaxFormLineTitle');
    case 'update_tax_form_line':
      return t('confirmAction.updateTaxFormLineTitle');
    case 'delete_tax_form_line':
      return t('confirmAction.deleteTaxFormLineTitle');
  }
}

/** The single card's message once a tax form action is applied. */
export function taxFormCardDone(type: TaxFormActionType, t: AiTranslator): string {
  switch (type) {
    case 'create_tax_form':
      return t('confirmAction.createdTaxForm');
    case 'update_tax_form':
      return t('confirmAction.updatedTaxForm');
    case 'delete_tax_form':
      return t('confirmAction.deletedTaxForm');
    case 'create_tax_form_line':
      return t('confirmAction.createdTaxFormLine');
    case 'update_tax_form_line':
      return t('confirmAction.updatedTaxFormLine');
    case 'delete_tax_form_line':
      return t('confirmAction.deletedTaxFormLine');
  }
}

/** The bulk card's title for a batch of one tax form operation. */
export function taxFormBulkTitle(type: TaxFormActionType, t: AiTranslator): string {
  switch (type) {
    case 'create_tax_form':
      return t('confirmAction.createTaxFormsTitle');
    case 'update_tax_form':
      return t('confirmAction.updateTaxFormsTitle');
    case 'delete_tax_form':
      return t('confirmAction.deleteTaxFormsTitle');
    case 'create_tax_form_line':
      return t('confirmAction.createTaxFormLinesTitle');
    case 'update_tax_form_line':
      return t('confirmAction.updateTaxFormLinesTitle');
    case 'delete_tax_form_line':
      return t('confirmAction.deleteTaxFormLinesTitle');
  }
}

/** The bulk card's message once a batch is applied, with how many rows were. */
export function taxFormBulkDone(
  type: TaxFormActionType,
  count: number,
  t: AiTranslator,
): string {
  switch (type) {
    case 'create_tax_form':
      return t('confirmAction.createdTaxForms', { count });
    case 'update_tax_form':
      return t('confirmAction.updatedTaxForms', { count });
    case 'delete_tax_form':
      return t('confirmAction.deletedTaxForms', { count });
    case 'create_tax_form_line':
      return t('confirmAction.createdTaxFormLines', { count });
    case 'update_tax_form_line':
      return t('confirmAction.updatedTaxFormLines', { count });
    case 'delete_tax_form_line':
      return t('confirmAction.deletedTaxFormLines', { count });
  }
}

/**
 * The labelled rows of a tax form card. Only what the action sets is shown: an
 * edit that leaves the description alone must not read as clearing it, and a
 * deletion says what goes with it and how many categories lose the reference.
 */
export function taxFormCardRows(
  type: TaxFormActionType,
  p: TaxFormFields,
  t: AiTranslator,
): Array<{ label: string; value: string }> {
  const none = t('confirmAction.none');
  const rows: Array<{ label: string; value: string }> = [];
  if (p.taxFormName !== undefined)
    rows.push({ label: t('confirmAction.taxForm'), value: p.taxFormName });
  if (p.previousName)
    rows.push({ label: t('confirmAction.taxFormCurrentName'), value: p.previousName });
  rows.push({
    label: p.previousName ? t('confirmAction.taxFormNewName') : t('confirmAction.name'),
    value: p.name || none,
  });
  if (p.previousTaxLineNumber !== undefined)
    rows.push({
      label: t('confirmAction.taxLineCurrentNumber'),
      value: p.previousTaxLineNumber || none,
    });
  if (p.taxLineNumber !== undefined)
    rows.push({ label: t('confirmAction.taxLineNumber'), value: p.taxLineNumber || none });
  if (p.taxFormDescription !== undefined)
    rows.push({
      label: t('confirmAction.taxFormDescription'),
      value: p.taxFormDescription || none,
    });
  if (p.taxFormJurisdiction !== undefined)
    rows.push({
      label: t('confirmAction.taxFormJurisdiction'),
      value: p.taxFormJurisdiction || none,
    });
  if (p.taxFormLines && p.taxFormLines.length > 0)
    rows.push({ label: t('confirmAction.taxFormLines'), value: p.taxFormLines.join('\n') });
  if (type === 'delete_tax_form')
    rows.push({
      label: t('confirmAction.taxFormLinesDeleted'),
      value: t('confirmAction.taxFormLineCount', { count: p.taxFormLineCount ?? 0 }),
    });
  if (p.taxFormCategoryCount !== undefined)
    rows.push({
      label: t('confirmAction.taxFormCategoriesLose'),
      value: t('confirmAction.taxFormCategoryCount', { count: p.taxFormCategoryCount }),
    });
  // Shown only when some use it: most people have no retirement plan.
  if (p.taxFormRetirementKindCount !== undefined && p.taxFormRetirementKindCount > 0)
    rows.push({
      label: t('confirmAction.taxFormRetirementKindsLose'),
      value: t('confirmAction.taxFormRetirementKindCount', { count: p.taxFormRetirementKindCount }),
    });
  return rows;
}

/** One bulk row's secondary line: each labelled row but the name, joined. */
export function taxFormBulkSecondary(
  type: TaxFormActionType,
  p: TaxFormFields,
  t: AiTranslator,
): string {
  const nameLabel = p.previousName ? t('confirmAction.taxFormNewName') : t('confirmAction.name');
  return taxFormCardRows(type, p, t)
    .filter((row) => row.label !== nameLabel)
    .map((row) => `${row.label}: ${row.value.replace(/\n/g, ', ')}`)
    .join(' · ');
}
