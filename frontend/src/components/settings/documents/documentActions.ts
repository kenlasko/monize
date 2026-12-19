import { buildTransactionsHref } from '@/lib/transactions-href';
import type { RowAction } from '@/components/ui/row-actions/rowAction';
import type { DocumentLibraryItem, DocumentParent } from '@/types/document-library';

export type TransactionParent = Extract<DocumentParent, { kind: 'transaction' }>;

/** The page that shows a parent, or null when its id could not be read. */
export function parentHref(parent: DocumentParent): string | null {
  switch (parent.kind) {
    case 'transaction':
      // 'all' so a transaction in a closed account is not hidden by the Active filter.
      return buildTransactionsHref({ targetTransactionId: parent.id, accountStatus: 'all' });
    case 'warranty':
      return `/warranties/${parent.id}`;
    case 'account':
      return `/accounts/${parent.id}`;
    case 'account-statement':
      return parent.accountId ? `/accounts/${parent.accountId}` : null;
    case 'shared-group':
      return `/shared-expenses/${parent.id}`;
    case 'shared-entry':
      return parent.groupId ? `/shared-expenses/${parent.groupId}` : null;
  }
}

export interface DocumentActionLabels {
  preview: string;
  editTransaction: string;
  viewInTransactions: string;
  openWarranty: string;
  openAccount: string;
  openSharedGroup: string;
  delete: string;
}

export interface DocumentActionHandlers {
  onPreview: (item: DocumentLibraryItem) => void;
  onEditTransaction: (parent: TransactionParent) => void;
  onDelete: (item: DocumentLibraryItem) => void;
  onNavigate: (href: string) => void;
}

const OPEN_LABEL = {
  warranty: 'openWarranty',
  account: 'openAccount',
  'account-statement': 'openAccount',
  'shared-group': 'openSharedGroup',
  'shared-entry': 'openSharedGroup',
} as const;

/**
 * One document's actions, for the inline `RowActions` and the long-press
 * `RowActionSheet` alike. While the row is the previous answer to a request the
 * reader has moved on from (`stale`), none of them acts.
 */
export function buildDocumentActions(
  item: DocumentLibraryItem,
  labels: DocumentActionLabels,
  handlers: DocumentActionHandlers,
  stale: boolean,
): RowAction[] {
  const { parent } = item;
  const href = parentHref(parent);
  const actions: RowAction[] = [
    {
      key: 'preview',
      label: labels.preview,
      icon: 'view',
      tone: 'view',
      disabled: stale,
      onClick: () => handlers.onPreview(item),
    },
  ];
  if (parent.kind === 'transaction') {
    actions.push(
      {
        key: 'edit-transaction',
        label: labels.editTransaction,
        icon: 'edit',
        tone: 'primary',
        disabled: stale,
        onClick: () => handlers.onEditTransaction(parent),
      },
      {
        key: 'view-in-transactions',
        label: labels.viewInTransactions,
        icon: 'transactions',
        tone: 'view',
        disabled: stale,
        hidden: href === null,
        onClick: () => href && handlers.onNavigate(href),
      },
    );
  } else {
    actions.push({
      key: 'open-parent',
      label: labels[OPEN_LABEL[parent.kind]],
      icon: 'open',
      tone: 'view',
      disabled: stale,
      hidden: href === null,
      onClick: () => href && handlers.onNavigate(href),
    });
  }
  actions.push({
    key: 'delete',
    label: labels.delete,
    icon: 'delete',
    tone: 'delete',
    destructive: true,
    disabled: stale,
    onClick: () => handlers.onDelete(item),
  });
  return actions;
}
