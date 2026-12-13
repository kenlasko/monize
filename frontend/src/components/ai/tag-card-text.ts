import type { useTranslations } from 'next-intl';
import type { PendingActionPreviewRow } from '@/types/ai';

type AiTranslator = ReturnType<typeof useTranslations<'ai'>>;

/**
 * What deleting a tag removes it from, as both cards show it: the rows that
 * carry it and, when any, the category tax form lines that require it
 * (issue #3021).
 */
export function tagRemovedFromText(
  row: Pick<PendingActionPreviewRow, 'tagCarriedCount' | 'tagTaxLineCount'>,
  t: AiTranslator,
): string {
  const carried = t('confirmAction.tagCarriedCount', { count: row.tagCarriedCount ?? 0 });
  return row.tagTaxLineCount
    ? t('confirmAction.tagRemovedFromWithTaxLines', {
        carried,
        taxLines: t('confirmAction.tagTaxLineCount', { count: row.tagTaxLineCount }),
      })
    : carried;
}

/**
 * The labelled rows of a tag card. A rename shows the name the tag has now
 * beside the one it gets; only what the action sets is shown, so a rename that
 * leaves the colour alone does not read as clearing it.
 */
export function tagCardRows(
  type: 'create_tag' | 'update_tag' | 'delete_tag',
  p: Pick<
    PendingActionPreviewRow,
    'name' | 'previousName' | 'tagColor' | 'tagIcon' | 'tagCarriedCount' | 'tagTaxLineCount'
  >,
  t: AiTranslator,
): Array<{ label: string; value: string }> {
  const none = t('confirmAction.none');
  const rows: Array<{ label: string; value: string }> = [];
  if (p.previousName) rows.push({ label: t('confirmAction.tagCurrentName'), value: p.previousName });
  rows.push({
    label: p.previousName ? t('confirmAction.tagNewName') : t('confirmAction.name'),
    value: p.name || none,
  });
  if (p.tagColor !== undefined) rows.push({ label: t('confirmAction.tagColor'), value: p.tagColor || none });
  if (p.tagIcon !== undefined) rows.push({ label: t('confirmAction.tagIcon'), value: p.tagIcon || none });
  if (type === 'delete_tag')
    rows.push({ label: t('confirmAction.tagRemovedFrom'), value: tagRemovedFromText(p, t) });
  return rows;
}
