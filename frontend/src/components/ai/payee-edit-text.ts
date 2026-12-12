import type { useTranslations } from 'next-intl';
import type { PendingActionPayeeEdit } from '@/types/ai';

type AiTranslator = ReturnType<typeof useTranslations<'ai'>>;

/**
 * What a payee merge moves to the payee it keeps, one line each: its
 * transactions always, and its scheduled transactions and the transaction
 * rules and custom reports that name it only when there are any. Both confirmation cards say it this way.
 */
export function mergeMovesText(preview: PendingActionPayeeEdit, t: AiTranslator): string {
  const lines = [
    t('confirmAction.mergeTransactionCount', { count: preview.mergeTransactionCount ?? 0 }),
  ];
  if (preview.mergeScheduledCount)
    lines.push(t('confirmAction.mergeScheduledCount', { count: preview.mergeScheduledCount }));
  if (preview.mergeRuleCount)
    lines.push(t('confirmAction.mergeRuleCount', { count: preview.mergeRuleCount }));
  if (preview.mergeReportCount)
    lines.push(t('confirmAction.mergeReportCount', { count: preview.mergeReportCount }));
  return lines.join('\n');
}

/**
 * A payee edit's alias changes and backfill as one bulk-row fragment each:
 * "Add aliases: ...", "Remove aliases: ..." and the count of uncategorized
 * transactions the default category reaches. Empty when the edit makes none.
 */
export function payeeAliasEditParts(
  row: PendingActionPayeeEdit,
  t: AiTranslator,
): string[] {
  const parts: string[] = [];
  if (row.addAliases && row.addAliases.length > 0)
    parts.push(t('confirmAction.aliasesAdded', { aliases: row.addAliases.join(', ') }));
  if (row.removeAliases && row.removeAliases.length > 0)
    parts.push(t('confirmAction.aliasesRemoved', { aliases: row.removeAliases.join(', ') }));
  if (row.transactionsToCategorize !== undefined)
    parts.push(
      t('confirmAction.transactionsToCategorize', { count: row.transactionsToCategorize }),
    );
  return parts;
}
