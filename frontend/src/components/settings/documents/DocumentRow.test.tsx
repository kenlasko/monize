import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/render';
import type { RowAction } from '@/components/ui/row-actions/rowAction';
import type { LongPressRowHandlers } from '@/hooks/useLongPress';
import type { DensityLevel } from '@/hooks/useTableDensity';
import type { DocumentLibraryItem, DocumentParent } from '@/types/document-library';
import { buildDocumentActions, type DocumentActionLabels } from './documentActions';
import { DocumentRow } from './DocumentRow';

const labels: DocumentActionLabels = {
  preview: 'Preview',
  editTransaction: 'Edit transaction',
  viewInTransactions: 'View in Transactions',
  openWarranty: 'Open warranty',
  openAccount: 'Open account',
  openSharedGroup: 'Open shared group',
  delete: 'Delete',
};

const handlers = {
  onPreview: vi.fn(),
  onEditTransaction: vi.fn(),
  onDelete: vi.fn(),
  onNavigate: vi.fn(),
};

function item(parent: DocumentParent): DocumentLibraryItem {
  return {
    id: 'doc-1',
    filename: 'receipt.pdf',
    contentType: 'application/pdf',
    byteSize: 2048,
    originalAttachmentId: null,
    originalByteSize: null,
    documentKind: 'other',
    createdAt: '2026-03-04T10:00:00.000Z',
    location: { provider: 'database', path: null, pathKind: null, pathWithheld: false },
    parent,
  };
}

const txParent: DocumentParent = {
  kind: 'transaction',
  id: 'tx-1',
  date: '2026-02-03',
  payeeName: 'Hardware Hut',
  amount: -42.5,
  currencyCode: 'CAD',
  accountId: 'acc-1',
  accountName: 'Chequing',
  linkedInvestmentTransactionId: null,
};

const noopRowHandlers: LongPressRowHandlers = {
  onClick: () => {},
  onContextMenu: () => {},
  onMouseDown: () => {},
  onMouseUp: () => {},
  onMouseLeave: () => {},
  onTouchStart: () => {},
  onTouchMove: () => {},
  onTouchEnd: () => {},
  onTouchCancel: () => {},
};

const accountParent: DocumentParent = { kind: 'account', id: 'acc-1', name: 'Chequing' };

function renderRow(doc: DocumentLibraryItem, actions: RowAction[], density: DensityLevel) {
  return render(
    <table>
      <tbody>
        <DocumentRow
          item={doc}
          density={density}
          cellPadding="px-4 py-3"
          actions={actions}
          wrapped={false}
          getRowHandlers={() => noopRowHandlers}
        />
      </tbody>
    </table>,
  );
}

describe('document row actions', () => {
  it('gives Preview and Open different icons', () => {
    const actions = buildDocumentActions(item(accountParent), labels, handlers, false);
    const preview = actions.find((a) => a.key === 'preview');
    const open = actions.find((a) => a.key === 'open-parent');
    expect(preview?.icon).toBe('view');
    expect(open?.icon).toBe('open');
  });

  it.each(['compact', 'dense'] as const)(
    'shows every action inline as icons at %s density, with no More actions menu',
    (density) => {
      const doc = item(txParent);
      renderRow(doc, buildDocumentActions(doc, labels, handlers, false), density);
      for (const label of ['Preview', 'Edit transaction', 'View in Transactions', 'Delete']) {
        expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
      }
      expect(screen.queryByRole('button', { name: /more actions/i })).not.toBeInTheDocument();
    },
  );

  it('folds the surplus text buttons behind More actions at normal density', () => {
    const doc = item(txParent);
    renderRow(doc, buildDocumentActions(doc, labels, handlers, false), 'normal');
    expect(screen.getByRole('button', { name: /more actions/i })).toBeInTheDocument();
  });

  it('paints the sticky actions cell with the card surface and lets the row hover show through', () => {
    const doc = item(accountParent);
    renderRow(doc, buildDocumentActions(doc, labels, handlers, false), 'compact');
    const cell = screen.getByRole('button', { name: 'Preview' }).closest('td');
    expect(cell?.className).toContain('sticky');
    expect(cell?.className).toContain('bg-white');
    expect(cell?.className).toContain('dark:bg-gray-800');
    expect(cell?.className).toContain('group-hover:bg-transparent');
    expect(cell?.className).not.toContain('dark:bg-gray-900');
  });
});
