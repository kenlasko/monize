'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { DensityToggleBar } from '@/components/ui/DensityToggle';
import { RowActionSheet } from '@/components/ui/row-actions/RowActionSheet';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { SortIcon } from '@/components/ui/SortIcon';
import { TABLE_BODY_CLASS, TABLE_CLASS, TH_CLASS, Th } from '@/components/ui/Table';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useLongPress } from '@/hooks/useLongPress';
import { useTableDensity } from '@/hooks/useTableDensity';
import { cn } from '@/lib/utils';
import { useDensityPreference } from '@/store/densityStore';
import type { DocumentLibraryItem, DocumentSortField } from '@/types/document-library';
import {
  buildDocumentActions,
  type DocumentActionHandlers,
  type DocumentActionLabels,
  type TransactionParent,
} from './documentActions';
import { DocumentRow } from './DocumentRow';

interface DocumentsTableProps {
  items: DocumentLibraryItem[];
  sortField: DocumentSortField;
  sortDirection: 'asc' | 'desc';
  onSort: (field: DocumentSortField) => void;
  onPreview: (item: DocumentLibraryItem) => void;
  onEditTransaction: (parent: TransactionParent) => void;
  onDelete: (item: DocumentLibraryItem) => void;
  /** True while a newer request is in flight: the rows on screen are the previous answer. */
  isStale?: boolean;
}

const PHONE_SORT_FIELDS = ['filename', 'byteSize', 'createdAt'] as const;

/**
 * One page of documents, sorted by the server. Row actions are the shared
 * `RowActions` in a sticky-right cell; a phone gets the same actions from the
 * long-press / right-click sheet. The columns shed by width (Path from `lg`,
 * Uploaded from `md`) and the text cells wrap or truncate, so the table fits
 * its card instead of scrolling the actions off screen.
 */
export function DocumentsTable({
  items,
  sortField,
  sortDirection,
  onSort,
  onPreview,
  onEditTransaction,
  onDelete,
  isStale = false,
}: DocumentsTableProps) {
  const t = useTranslations('settings.documents');
  const router = useRouter();
  const { density } = useDensityPreference('documents');
  const { cellPadding, headerPadding } = useTableDensity(density);
  const isMobile = useIsMobile();
  const wrapped = isMobile && density === 'normal';
  const [sheetId, setSheetId] = useState<string | null>(null);

  const labels = useMemo<DocumentActionLabels>(
    () => ({
      preview: t('actions.preview'),
      editTransaction: t('actions.editTransaction'),
      viewInTransactions: t('actions.viewInTransactions'),
      openWarranty: t('actions.openWarranty'),
      openAccount: t('actions.openAccount'),
      openSharedGroup: t('actions.openSharedGroup'),
      delete: t('actions.delete'),
    }),
    [t],
  );
  const handlers = useMemo<DocumentActionHandlers>(
    () => ({ onPreview, onEditTransaction, onDelete, onNavigate: (href) => router.push(href) }),
    [onPreview, onEditTransaction, onDelete, router],
  );
  const rowActions = useMemo(
    () => items.map((item) => buildDocumentActions(item, labels, handlers, isStale)),
    [items, labels, handlers, isStale],
  );

  const { getRowHandlers } = useLongPress<DocumentLibraryItem>({
    onLongPress: (item) => setSheetId(item.id),
  });
  const sheetItem = sheetId ? (items.find((item) => item.id === sheetId) ?? null) : null;

  const headerClass = cn(TH_CLASS, headerPadding);
  const sortProps = { sortField, sortDirection, onSort } as const;
  const sortLabels = {
    filename: t('columns.filename'),
    byteSize: t('columns.size'),
    createdAt: t('columns.uploaded'),
  } as const;

  return (
    <div>
      <DensityToggleBar view="documents" />
      <div className="overflow-x-auto scrollbar-slim" aria-busy={isStale}>
        <table className={cn(TABLE_CLASS, isStale && 'opacity-60')}>
          <thead className="bg-gray-50 dark:bg-gray-800">
            {wrapped ? (
              <tr>
                <th
                  className={cn(headerPadding, 'text-left')}
                  aria-sort={sortDirection === 'asc' ? 'ascending' : 'descending'}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                      {t('sortLabel')}
                    </span>
                    {PHONE_SORT_FIELDS.map((field) => (
                      <button
                        key={field}
                        type="button"
                        aria-pressed={sortField === field}
                        onClick={() => onSort(field)}
                        className="flex min-h-[30px] items-center rounded px-2 py-1 text-xs font-medium uppercase tracking-wider text-gray-500 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-gray-400"
                      >
                        {sortLabels[field]}
                        <SortIcon field={field} sortField={sortField} sortDirection={sortDirection} />
                      </button>
                    ))}
                  </div>
                </th>
              </tr>
            ) : (
              <tr>
                <SortableHeader field="filename" {...sortProps} className={headerClass}>
                  {sortLabels.filename}
                </SortableHeader>
                <Th className={cn(headerPadding, 'hidden lg:table-cell')}>{t('columns.path')}</Th>
                <Th className={headerPadding}>{t('columns.attachedTo')}</Th>
                <SortableHeader field="byteSize" align="right" {...sortProps} className={headerClass}>
                  {sortLabels.byteSize}
                </SortableHeader>
                <SortableHeader
                  field="createdAt"
                  {...sortProps}
                  className={cn(headerClass, 'hidden md:table-cell')}
                >
                  {sortLabels.createdAt}
                </SortableHeader>
                <Th
                  align="right"
                  className={cn(
                    headerPadding,
                    'sticky right-0 hidden bg-gray-50 min-[480px]:table-cell dark:bg-gray-800',
                  )}
                >
                  {t('columns.actions')}
                </Th>
              </tr>
            )}
          </thead>
          <tbody className={TABLE_BODY_CLASS}>
            {items.map((item, index) => (
              <DocumentRow
                key={item.id}
                item={item}
                density={density}
                cellPadding={cellPadding}
                actions={rowActions[index]}
                wrapped={wrapped}
                getRowHandlers={getRowHandlers}
              />
            ))}
          </tbody>
        </table>
      </div>
      <RowActionSheet
        isOpen={sheetItem !== null && !isStale}
        title={sheetItem?.filename ?? ''}
        actions={sheetItem ? buildDocumentActions(sheetItem, labels, handlers, isStale) : []}
        onClose={() => setSheetId(null)}
      />
    </div>
  );
}
