'use client';

import { memo } from 'react';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { CellLabel, Td } from '@/components/ui/Table';
import { RowActions } from '@/components/ui/row-actions/RowActions';
import type { RowAction } from '@/components/ui/row-actions/rowAction';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { LongPressRowHandlers } from '@/hooks/useLongPress';
import type { DensityLevel } from '@/hooks/useTableDensity';
import { cn } from '@/lib/utils';
import { useTranslations } from 'next-intl';
import type { DocumentLibraryItem } from '@/types/document-library';
import { DocumentAttachedTo } from './DocumentAttachedTo';
import { DocumentLocationCell } from './DocumentLocationCell';

interface DocumentRowProps {
  item: DocumentLibraryItem;
  density: DensityLevel;
  cellPadding: string;
  actions: RowAction[];
  /** Phone at Normal density: one captioned card; the actions live in the long-press sheet. */
  wrapped: boolean;
  getRowHandlers: (item: DocumentLibraryItem) => LongPressRowHandlers;
}

/** One document: the tier row (columns appear as the width allows) or, on a phone, a card. */
export const DocumentRow = memo(function DocumentRow({
  item,
  density,
  cellPadding,
  actions,
  wrapped,
  getRowHandlers,
}: DocumentRowProps) {
  const t = useTranslations('settings.documents');
  const { formatBytes } = useNumberFormat();
  const { formatDateTime } = useDateFormat();

  const size = (
    <>
      <div>{formatBytes(item.byteSize)}</div>
      {item.originalByteSize !== null && (
        <div className="text-xs text-gray-500 dark:text-gray-400">
          {t('size.original', { size: formatBytes(item.originalByteSize) })}
        </div>
      )}
    </>
  );
  const uploaded = formatDateTime(item.createdAt);
  const rowClass = `ui-list-row group select-none ${HOVER_ROW_ON_CARD}`;

  if (wrapped) {
    return (
      <tr className={rowClass} {...getRowHandlers(item)}>
        <td className="p-0">
          <div className={cellPadding}>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2">
              <div className="min-w-0 break-words text-sm font-medium text-gray-900 dark:text-gray-100">
                {item.filename}
              </div>
              <div className="whitespace-nowrap text-right text-sm text-gray-700 dark:text-gray-300">
                {size}
              </div>
              <div className="col-span-2 min-w-0 text-sm">
                <CellLabel>{t('columns.attachedTo')}</CellLabel>
                <DocumentAttachedTo parent={item.parent} />
              </div>
              <div className="col-span-2 min-w-0 text-sm">
                <CellLabel>{t('columns.path')}</CellLabel>
                <DocumentLocationCell location={item.location} />
              </div>
              <div className="col-span-2 text-xs text-gray-500 dark:text-gray-400">
                {t('columns.uploaded')}: {uploaded}
              </div>
            </div>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr className={rowClass} {...getRowHandlers(item)}>
      <Td className={cn(cellPadding, 'max-w-[16rem] break-words font-medium')} title={item.filename}>
        {item.filename}
      </Td>
      <Td className={cn(cellPadding, 'hidden max-w-[16rem] lg:table-cell')}>
        <DocumentLocationCell location={item.location} />
      </Td>
      <Td className={cn(cellPadding, 'max-w-[16rem]')}>
        <DocumentAttachedTo parent={item.parent} />
      </Td>
      <Td align="right" className={cn(cellPadding, 'whitespace-nowrap')}>
        {size}
      </Td>
      <Td className={cn(cellPadding, 'hidden whitespace-nowrap md:table-cell')}>{uploaded}</Td>
      <Td
        align="right"
        className={cn(
          cellPadding,
          // On the card's surface, and clear on hover so the row's HOVER_ROW_ON_CARD shows through.
          'sticky right-0 hidden whitespace-nowrap bg-white font-medium min-[480px]:table-cell dark:bg-gray-800 group-hover:bg-transparent',
        )}
      >
        {/* Icons fit every action inline; only Normal's text labels fold the surplus. */}
        <RowActions
          actions={actions}
          density={density}
          maxInline={density === 'normal' ? 3 : undefined}
        />
      </Td>
    </tr>
  );
});
