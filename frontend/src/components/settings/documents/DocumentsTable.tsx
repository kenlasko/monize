'use client';

import { useTranslations } from 'next-intl';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { TABLE_BODY_CLASS, TABLE_CLASS, TH_CLASS, Td, Th } from '@/components/ui/Table';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DocumentLibraryItem, DocumentParent, DocumentSortField } from '@/types/document-library';
import { DocumentAttachedTo } from './DocumentAttachedTo';
import { DocumentLocationCell } from './DocumentLocationCell';
import { DocumentRowActions } from './DocumentRowActions';

interface DocumentsTableProps {
  items: DocumentLibraryItem[];
  sortField: DocumentSortField;
  sortDirection: 'asc' | 'desc';
  onSort: (field: DocumentSortField) => void;
  loadingTransactionId: string | null;
  onPreview: (item: DocumentLibraryItem) => void;
  onEditTransaction: (parent: Extract<DocumentParent, { kind: 'transaction' }>) => void;
  onDelete: (item: DocumentLibraryItem) => void;
  /** True while a newer request is in flight: the rows on screen are the previous answer. */
  isStale?: boolean;
}

/** One page of documents, sorted by the server. */
export function DocumentsTable({
  items,
  sortField,
  sortDirection,
  onSort,
  loadingTransactionId,
  onPreview,
  onEditTransaction,
  onDelete,
  isStale = false,
}: DocumentsTableProps) {
  const t = useTranslations('settings.documents');
  const { formatBytes } = useNumberFormat();
  const { formatDateTime } = useDateFormat();

  const sortProps = { sortField, sortDirection, onSort, className: TH_CLASS } as const;

  return (
    <div className="overflow-x-auto scrollbar-slim" aria-busy={isStale}>
      <table className={`${TABLE_CLASS} ${isStale ? 'opacity-60' : ''}`}>
        <thead>
          <tr>
            <SortableHeader field="filename" {...sortProps}>
              {t('columns.filename')}
            </SortableHeader>
            <Th>{t('columns.path')}</Th>
            <Th>{t('columns.attachedTo')}</Th>
            <SortableHeader field="byteSize" align="right" {...sortProps}>
              {t('columns.size')}
            </SortableHeader>
            <SortableHeader field="createdAt" {...sortProps}>
              {t('columns.uploaded')}
            </SortableHeader>
            <Th align="right">{t('columns.actions')}</Th>
          </tr>
        </thead>
        <tbody className={TABLE_BODY_CLASS}>
          {items.map((item) => (
            <tr key={item.id}>
              <Td className="max-w-xs break-words font-medium">{item.filename}</Td>
              <Td>
                <DocumentLocationCell location={item.location} />
              </Td>
              <Td>
                <DocumentAttachedTo parent={item.parent} />
              </Td>
              <Td align="right" className="whitespace-nowrap">
                <div>{formatBytes(item.byteSize)}</div>
                {item.originalByteSize !== null && (
                  <div className="text-xs text-gray-500 dark:text-gray-400">
                    {t('size.original', { size: formatBytes(item.originalByteSize) })}
                  </div>
                )}
              </Td>
              <Td className="whitespace-nowrap">{formatDateTime(item.createdAt)}</Td>
              <Td align="right">
                <DocumentRowActions
                  item={item}
                  isLoadingTransaction={
                    item.parent.kind === 'transaction' &&
                    loadingTransactionId === item.parent.id
                  }
                  disabled={isStale}
                  onPreview={onPreview}
                  onEditTransaction={onEditTransaction}
                  onDelete={onDelete}
                />
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
