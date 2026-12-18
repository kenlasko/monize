import type { DocumentKind } from './attachment';

/** What a document in the library hangs off. */
export const DOCUMENT_PARENT_KINDS = [
  'transaction',
  'warranty',
  'account',
  'account-statement',
  'shared-group',
  'shared-entry',
] as const;

export type DocumentParentKind = (typeof DOCUMENT_PARENT_KINDS)[number];

/**
 * The row a document hangs off, with the labels the library shows for it. A
 * `null` label means the server could not read the parent (another owner's row,
 * or one deleted a moment ago): it is unknown, never an empty string.
 */
export type DocumentParent =
  | {
      kind: 'transaction';
      id: string;
      date: string | null;
      payeeName: string | null;
      amount: number | null;
      currencyCode: string | null;
      accountId: string | null;
      accountName: string | null;
      /** Set on a transaction that is one leg of an investment: edited in Investments. */
      linkedInvestmentTransactionId: string | null;
    }
  | { kind: 'warranty'; id: string; name: string | null }
  | { kind: 'account'; id: string; name: string | null }
  | {
      kind: 'account-statement';
      id: string;
      accountId: string | null;
      accountName: string | null;
      statementDate: string | null;
    }
  | { kind: 'shared-group'; id: string; name: string | null }
  | {
      kind: 'shared-entry';
      id: string;
      groupId: string | null;
      groupName: string | null;
      title: string | null;
      entryDate: string | null;
    };

/** `host` and `container` are two views of the same folder; `object` is an object-store URL. */
export type DocumentPathKind = 'host' | 'container' | 'object';

export interface DocumentLocation {
  /** The row's own storage provider: `database`, `local`, `s3` or another. */
  provider: string;
  /** Descriptive only; `null` for the database provider or when not derivable. */
  path: string | null;
  pathKind: DocumentPathKind | null;
  /** True for a non-administrator: `path` and `pathKind` are null because they were not sent, not because there is none. */
  pathWithheld: boolean;
}

export interface DocumentLibraryItem {
  id: string;
  filename: string;
  contentType: string;
  /** This file only; a scan's original is counted in `originalByteSize`. */
  byteSize: number;
  originalAttachmentId: string | null;
  originalByteSize: number | null;
  documentKind: DocumentKind;
  createdAt: string;
  location: DocumentLocation;
  parent: DocumentParent;
}

export interface DocumentLibraryPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface DocumentLibraryPage {
  data: DocumentLibraryItem[];
  pagination: DocumentLibraryPagination;
}

export const DOCUMENT_SORT_FIELDS = [
  'createdAt',
  'filename',
  'byteSize',
  'contentType',
] as const;

export type DocumentSortField = (typeof DOCUMENT_SORT_FIELDS)[number];

export interface DocumentLibraryParams {
  page?: number;
  limit?: number;
  parentKind?: DocumentParentKind;
  search?: string;
  sort?: DocumentSortField;
  order?: 'asc' | 'desc';
}

export interface DocumentLibrarySummary {
  /** Primaries: what the table lists. */
  totalItems: number;
  /** Every row the user stores, scan originals included. */
  totalBytes: number;
  scanOriginals: { count: number; bytes: number };
  byContentType: Array<{ contentType: string; count: number; bytes: number }>;
  byParentKind: Array<{ kind: DocumentParentKind; count: number; bytes: number }>;
  byStorageProvider: Array<{ provider: string; count: number; bytes: number }>;
  /** Where new uploads go. */
  activeStorageProvider: string;
  largest: { id: string; filename: string; byteSize: number } | null;
}
