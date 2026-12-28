'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShieldCheckIcon } from '@heroicons/react/24/outline';
import { LinkifiedText } from '@/components/ui/LinkifiedText';
import { CategoryGlyph } from '@/components/categories/CategoryGlyph';
import { WarrantyStatusBadge } from '@/components/warranties/WarrantyStatusBadge';
import { AttachmentPreviewDialog, type PreviewTarget } from '@/components/transactions/AttachmentPreviewDialog';
import {
  loadTransactionAttachments,
  TransactionAttachmentList,
  transactionItemClass,
  TransactionItemsFailed,
  TransactionItemsLoading,
} from '@/components/transactions/TransactionAttachmentList';
import { rowHasWarranties } from '@/components/transactions/WarrantyBadge';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useTransactionItems } from '@/hooks/useTransactionItems';
import { transferDirection } from '@/lib/transfer-label';
import { warrantiesApi } from '@/lib/warranties';
import type { Tag } from '@/types/tag';
import { PebbleTagPill } from './PebbleRowTags';
import type { Transaction, TransactionSplit } from '@/types/transaction';
import type { Warranty } from '@/types/warranty';

/**
 * The Pebble inspector's sections beyond its field rows: a split's lines, the
 * row's attachments (each opening `AttachmentPreviewDialog`) and its
 * warranties (each a link to the warranty's page). Like the inspector itself
 * they add no figure of their own: the lines are the row's `splits`, and the
 * two lists are what the row's `attachmentCount` and `warrantyCount` say it
 * has, fetched only when that count is above zero.
 */

// The inspector is the card the register's rows sit on, so its list rows lift
// as those do.
const LIST_ITEM_CLASS = transactionItemClass('page');

function InspectorSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-gray-100 pt-3 dark:border-gray-800">
      <h4 className="!font-sans !text-sm font-normal text-gray-500 dark:text-gray-400">{title}</h4>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function splitColor(
  split: TransactionSplit,
  categoryColorMap: Map<string, string | null> | undefined,
): string | null | undefined {
  return split.category ? (categoryColorMap?.get(split.category.id) ?? split.category.color) : null;
}

/**
 * A split line's own tags, as small pills under its label. They are the
 * line's, not the transaction's: the transaction's own tags stay in the
 * inspector's field rows, captioned as the transaction's when it is split.
 */
function SplitLineTags({ tags }: { tags: Tag[] }) {
  const t = useTranslations('transactions');
  return (
    <span
      role="list"
      aria-label={t('list.pebble.splitTags')}
      data-testid="pebble-inspector-split-tags"
      className="mt-1 flex flex-wrap gap-1"
    >
      {tags.map((tag) => (
        <PebbleTagPill key={tag.id} tag={tag} role="listitem" />
      ))}
    </span>
  );
}

/** A split's lines, in their stored order, each with its signed amount, memo and tags. */
export function InspectorSplits({
  tx,
  categoryLabelMap,
  categoryColorMap,
  categoryIconMap,
}: {
  tx: Transaction;
  categoryLabelMap?: Map<string, string>;
  categoryColorMap?: Map<string, string | null>;
  categoryIconMap?: Map<string, string | null>;
}) {
  const t = useTranslations('transactions');
  const tsec = useTranslations('securities');
  const { formatCurrency } = useNumberFormat();
  if (!tx.isSplit || !tx.splits || tx.splits.length === 0) return null;

  const lineLabel = (split: TransactionSplit): string => {
    if (split.transferAccountId) {
      const name = split.transferAccount?.name;
      if (!name) return t('list.row.transfer');
      return t('list.pebble.transferLabel', { direction: transferDirection(split.amount), name });
    }
    const inv = split.investmentTransaction;
    if (inv) {
      const action = tsec(`transactionHistory.actionLabels.${inv.action}` as Parameters<typeof tsec>[0]);
      return inv.security?.symbol ? `${action}: ${inv.security.symbol}` : action;
    }
    if (!split.category) return t('list.row.uncategorized');
    return categoryLabelMap?.get(split.category.id) ?? split.category.name;
  };

  return (
    <InspectorSection title={t('list.pebble.splits')}>
      <ul data-testid="pebble-inspector-splits" className="flex flex-col gap-2">
        {tx.splits.map((split, index) => {
          const amount = Number(split.amount);
          const color = splitColor(split, categoryColorMap);
          const icon = split.category ? (categoryIconMap?.get(split.category.id) ?? split.category.icon) : null;
          const isTransfer = !!split.transferAccountId;
          return (
            <li key={split.id || index} className="flex items-start justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-start gap-2">
                {icon && !isTransfer ? (
                  <CategoryGlyph icon={icon} color={color} size={16} className="mt-0.5 shrink-0" />
                ) : (
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${isTransfer ? 'border-2 border-current box-border' : 'bg-gray-400'}`}
                    style={!isTransfer && color ? { backgroundColor: color } : undefined}
                  />
                )}
                <span className="min-w-0">
                  <span className="block break-words font-semibold">{lineLabel(split)}</span>
                  {split.memo && (
                    <span className="block break-words text-xs text-gray-500 dark:text-gray-400">
                      <LinkifiedText text={split.memo} />
                    </span>
                  )}
                  {split.tags && split.tags.length > 0 && <SplitLineTags tags={split.tags} />}
                </span>
              </span>
              <span
                className={`shrink-0 whitespace-nowrap font-semibold ${amount > 0 ? 'text-green-700 dark:text-green-400' : ''}`}
              >
                {formatCurrency(amount, tx.currencyCode)}
              </span>
            </li>
          );
        })}
      </ul>
    </InspectorSection>
  );
}

/**
 * The row's attachments, its own and its warranties' documents (what
 * `attachmentCount` counts), each opening the preview. The preview target is
 * held in state so it keeps one identity while it is open.
 */
export function InspectorAttachments({ tx }: { tx: Transaction }) {
  const t = useTranslations('transactions');
  const count = tx.attachmentCount ?? 0;
  const attachments = useTransactionItems(tx.id, count, loadTransactionAttachments);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  if (count <= 0) return null;

  return (
    <InspectorSection title={t('list.header.attachments')}>
      <TransactionAttachmentList
        attachments={attachments}
        surface="page"
        data-testid="pebble-inspector-attachments"
        onOpen={(attachment) => setPreview({ kind: 'saved', attachment })}
      />
      <AttachmentPreviewDialog isOpen={preview !== null} target={preview} onClose={() => setPreview(null)} />
    </InspectorSection>
  );
}

const loadWarranties = async (transactionId: string): Promise<Warranty[]> =>
  (await warrantiesApi.list({ transactionId })).data;

/** The row's warranties, each a link to its detail page. */
export function InspectorWarranties({ tx }: { tx: Transaction }) {
  const t = useTranslations('transactions');
  const count = rowHasWarranties(tx) ? tx.warrantyCount! : 0;
  const { items, failed, retry } = useTransactionItems(tx.id, count, loadWarranties);
  if (count <= 0) return null;

  let body: React.ReactNode;
  if (failed) body = <TransactionItemsFailed message={t('form.warranties.loadError')} onRetry={retry} />;
  else if (items === null) body = <TransactionItemsLoading />;
  else if (items.length === 0)
    body = <p className="text-sm text-gray-500 dark:text-gray-400">{t('form.warranties.empty')}</p>;
  else
    body = (
      <ul data-testid="pebble-inspector-warranties" className="-mx-2 flex flex-col">
        {items.map((warranty) => (
          <li key={warranty.id}>
            <Link href={`/warranties/${warranty.id}`} className={LIST_ITEM_CLASS}>
              <ShieldCheckIcon className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm text-blue-600 dark:text-blue-400">{warranty.name}</span>
              <WarrantyStatusBadge warranty={warranty} className="shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    );

  return <InspectorSection title={t('form.warranties.title')}>{body}</InspectorSection>;
}
