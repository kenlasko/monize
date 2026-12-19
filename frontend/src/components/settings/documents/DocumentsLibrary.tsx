'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { AttachmentPreviewDialog, type PreviewTarget } from '@/components/transactions/AttachmentPreviewDialog';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ListBottomPager } from '@/components/ui/ListBottomPager';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { attachmentsApi } from '@/lib/attachments';
import { getErrorMessage } from '@/lib/errors';
import type {
  DocumentLibraryItem,
  DocumentParent,
  DocumentParentKind,
  DocumentSortField,
} from '@/types/document-library';
import {
  DocumentTransactionEditor,
  type DocumentTransactionEditorHandle,
} from './DocumentTransactionEditor';
import { DocumentsSummary } from './DocumentsSummary';
import { DocumentsTable } from './DocumentsTable';
import { DocumentsToolbar } from './DocumentsToolbar';
import { useDocumentPage, useDocumentSummary } from './useDocumentLibrary';

export const DOCUMENTS_PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;

/** A column's first click: newest and biggest first, names A to Z. */
const FIRST_DIRECTION: Record<DocumentSortField, 'asc' | 'desc'> = {
  createdAt: 'desc',
  byteSize: 'desc',
  filename: 'asc',
  contentType: 'asc',
};

interface Sort {
  field: DocumentSortField;
  direction: 'asc' | 'desc';
}

/** The page body: summary, filters, the sortable paginated table and its row actions. */
export function DocumentsLibrary() {
  const t = useTranslations('settings.documents');
  const tAttachments = useTranslations('attachments');
  const tTransactions = useTranslations('transactions');
  const router = useRouter();

  const [parentKind, setParentKind] = useState<DocumentParentKind | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedValue(searchInput.trim(), SEARCH_DEBOUNCE_MS);
  const [sort, setSort] = useState<Sort>({ field: 'createdAt', direction: 'desc' });
  const [reloadTick, setReloadTick] = useState(0);

  // The page number belongs to the filters it was chosen under: a different
  // filter, search or sort starts at page 1 without an effect resetting it.
  const filterKey = `${parentKind ?? ''}|${search}|${sort.field}|${sort.direction}`;
  const [pageState, setPageState] = useState({ filterKey, page: 1 });
  const page = pageState.filterKey === filterKey ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ filterKey, page: next });

  const list = useDocumentPage(
    {
      page,
      limit: DOCUMENTS_PAGE_SIZE,
      ...(parentKind ? { parentKind } : {}),
      ...(search ? { search } : {}),
      sort: sort.field,
      order: sort.direction,
    },
    reloadTick,
  );
  // Rows deleted elsewhere can leave the page we asked for past the end: step
  // back to the last page that has rows rather than call the library empty.
  const lastPage = list.data ? Math.max(1, list.data.pagination.totalPages) : page;
  if (list.data && list.data.data.length === 0 && list.data.pagination.total > 0 && lastPage < page) {
    setPage(lastPage);
  }
  const summary = useDocumentSummary(reloadTick);
  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentLibraryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [loadingTransactionId, setLoadingTransactionId] = useState<string | null>(null);
  const editor = useRef<DocumentTransactionEditorHandle>(null);
  // A second confirm while a delete is in flight would send a second DELETE.
  const deleteInFlight = useRef(false);

  // The register's own rule: a leg of an investment is edited in Investments.
  const handleEditTransaction = (parent: Extract<DocumentParent, { kind: 'transaction' }>) => {
    if (parent.linkedInvestmentTransactionId) {
      toast(tTransactions('page.toasts.investmentLinked'));
      router.push(`/investments?edit=${parent.linkedInvestmentTransactionId}`);
      return;
    }
    editor.current?.edit(parent.id);
  };

  const handleSort = (field: DocumentSortField) =>
    setSort((current) =>
      current.field === field
        ? { field, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { field, direction: FIRST_DIRECTION[field] },
    );

  const handleDelete = async () => {
    if (!deleteTarget || deleteInFlight.current) return;
    deleteInFlight.current = true;
    const target = deleteTarget;
    setDeleting(true);
    try {
      await attachmentsApi.delete(target.id);
      toast.success(tAttachments('deleted'));
      setDeleteTarget(null);
      // Deleting the last row of a later page would leave it empty.
      if (page > 1 && list.data?.data.length === 1) setPage(page - 1);
      reload();
    } catch (error) {
      toast.error(getErrorMessage(error, tAttachments('deleteFailed')));
    } finally {
      setDeleting(false);
      deleteInFlight.current = false;
    }
  };

  const shown = list.data ?? (list.isLoading ? list.previous : null);
  const isFiltered = parentKind !== null || search !== '';

  const renderList = () => {
    if (list.failed) {
      return (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 p-6">
          <p className="text-sm text-gray-700 dark:text-gray-300">{t('loadFailed')}</p>
          <Button variant="outline" size="sm" onClick={reload}>
            {t('retry')}
          </Button>
        </div>
      );
    }
    if (shown === null) return <TableSkeleton rows={5} columns={6} />;
    if (shown.data.length === 0 && !list.isLoading) {
      return (
        <EmptyState
          title={isFiltered ? t('emptyFiltered.title') : t('empty.title')}
          description={isFiltered ? t('emptyFiltered.description') : t('empty.description')}
        />
      );
    }
    return (
      <DocumentsTable
        items={shown.data}
        sortField={sort.field}
        sortDirection={sort.direction}
        onSort={handleSort}
        isStale={list.isLoading}
        loadingTransactionId={loadingTransactionId}
        onPreview={(item) =>
          setPreview({
            kind: 'saved',
            attachment: {
              id: item.id,
              filename: item.filename,
              contentType: item.contentType,
              originalAttachmentId: item.originalAttachmentId,
            },
          })
        }
        onEditTransaction={handleEditTransaction}
        onDelete={setDeleteTarget}
      />
    );
  };

  return (
    <>
      <DocumentsSummary
        summary={summary.data}
        isLoading={summary.isLoading}
        failed={summary.failed}
        onRetry={reload}
      />
      <DocumentsToolbar
        parentKind={parentKind}
        onParentKindChange={setParentKind}
        search={searchInput}
        onSearchChange={setSearchInput}
      />
      <Card>{renderList()}</Card>
      {shown && !list.failed && !list.isLoading && shown.data.length > 0 && (
        <ListBottomPager
          currentPage={shown.pagination.page}
          totalPages={shown.pagination.totalPages}
          totalItems={shown.pagination.total}
          pageSize={shown.pagination.limit}
          onPageChange={setPage}
          itemName={t('pagination.itemName')}
          totalLabel={t('pagination.total', { count: shown.pagination.total })}
        />
      )}

      <AttachmentPreviewDialog
        isOpen={preview !== null}
        target={preview}
        onClose={() => setPreview(null)}
      />
      <ConfirmDialog
        isOpen={deleteTarget !== null}
        title={tAttachments('deleteConfirmTitle')}
        message={tAttachments('deleteConfirmMessage', { name: deleteTarget?.filename ?? '' })}
        confirmLabel={tAttachments('delete')}
        variant="danger"
        pushHistory
        onConfirm={handleDelete}
        onCancel={() => (deleting ? undefined : setDeleteTarget(null))}
      />
      <DocumentTransactionEditor
        ref={editor}
        onSaved={reload}
        onLoadingChange={setLoadingTransactionId}
      />
    </>
  );
}
