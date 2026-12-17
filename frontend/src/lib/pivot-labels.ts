import type { PivotAxisResult, PivotHeader } from '@/types/pivot';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * A pivot header's label in the reader's language: the header of lines with
 * nothing on the axis (untagged, no payee), an account type, and a parent
 * category's own postings are named by the client; every other label is the
 * name the server read (a category, a payee, a tag value, a period).
 *
 * @param t the `reports` translator
 * @param tc the `common` translator, for account type names
 */
export function pivotHeaderLabel(
  t: Translate,
  tc: Translate,
  axis: Pick<PivotAxisResult, 'field' | 'tagKey'>,
  header: PivotHeader,
): string {
  if (header.special === 'noValue') return t('pivot.special.noValue', { key: axis.tagKey ?? '' });
  if (header.special) return t(`pivot.special.${header.special}`);
  if (axis.field === 'ACCOUNT_TYPE') return tc(`accountTypes.${header.key}`);
  if (header.own) return t('pivot.ownPostings', { name: header.label });
  return header.label;
}

/**
 * An axis's name: its field's, or for a tag-key axis the key itself
 * (`Project`), which is what the reader named the headers by.
 */
export function pivotAxisLabel(
  t: Translate,
  axis: Pick<PivotAxisResult, 'field' | 'tagKey'>,
  namespace: 'pivotField' | 'investmentPivotField' = 'pivotField',
): string {
  if (axis.field === 'TAG_KEY' && axis.tagKey) return axis.tagKey;
  return t(`pivot.${namespace}.${axis.field}`);
}
