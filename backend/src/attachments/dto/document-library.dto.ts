import { ApiProperty } from "@nestjs/swagger";
import {
  ATTACHMENT_PARENT_KINDS,
  DOCUMENT_KINDS,
  type AttachmentParentKind,
  type DocumentKind,
} from "../attachment-parent";
import type { AttachmentPathKind } from "../storage/attachment-storage.interface";

/**
 * What a document in the Settings > Documents list hangs off, with the labels
 * the list shows for it. A `null` label means the parent row could not be read
 * (another owner's row under RLS, or a concurrent delete): unknown, never an
 * empty string.
 */
export type DocumentParent =
  | {
      kind: "transaction";
      id: string;
      date: string | null;
      payeeName: string | null;
      amount: number | null;
      currencyCode: string | null;
      accountId: string | null;
      accountName: string | null;
      /**
       * The investment transaction this row is the cash leg of, or null. The
       * register edits such a row on the investments page, never in the
       * transaction form, and so must the library.
       */
      linkedInvestmentTransactionId: string | null;
    }
  | { kind: "warranty"; id: string; name: string | null }
  | { kind: "account"; id: string; name: string | null }
  | {
      kind: "account-statement";
      id: string;
      accountId: string | null;
      accountName: string | null;
      statementDate: string | null;
    }
  | { kind: "shared-group"; id: string; name: string | null }
  | {
      kind: "shared-entry";
      id: string;
      groupId: string | null;
      groupName: string | null;
      title: string | null;
      entryDate: string | null;
    };

const PATH_KINDS: readonly AttachmentPathKind[] = [
  "host",
  "container",
  "object",
];

/**
 * Swagger's view of `DocumentParent`: one object whose fields depend on
 * `kind`. The TypeScript union above is the exact shape.
 */
export class DocumentParentDto {
  @ApiProperty({ enum: ATTACHMENT_PARENT_KINDS })
  kind: AttachmentParentKind;

  @ApiProperty({ description: "The parent row's id" })
  id: string;

  @ApiProperty({
    required: false,
    nullable: true,
    description: "transaction: YYYY-MM-DD",
  })
  date?: string | null;

  @ApiProperty({ required: false, nullable: true, description: "transaction" })
  payeeName?: string | null;

  @ApiProperty({ required: false, nullable: true, description: "transaction" })
  amount?: number | null;

  @ApiProperty({ required: false, nullable: true, description: "transaction" })
  currencyCode?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: "transaction, account-statement",
  })
  accountId?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: "transaction, account-statement",
  })
  accountName?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description:
      "transaction: the investment transaction this row is the cash leg of; edit it at /investments?edit=<id>",
  })
  linkedInvestmentTransactionId?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: "warranty, account, shared-group",
  })
  name?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: "account-statement: YYYY-MM-DD",
  })
  statementDate?: string | null;

  @ApiProperty({ required: false, nullable: true, description: "shared-entry" })
  groupId?: string | null;

  @ApiProperty({ required: false, nullable: true, description: "shared-entry" })
  groupName?: string | null;

  @ApiProperty({ required: false, nullable: true, description: "shared-entry" })
  title?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    description: "shared-entry: YYYY-MM-DD",
  })
  entryDate?: string | null;
}

export class DocumentLocationDto {
  @ApiProperty({
    example: "local",
    description: "The row's own storage_provider",
  })
  provider: string;

  @ApiProperty({
    nullable: true,
    description:
      "Where the bytes live, descriptive only, shown to administrators alone; null for a non-administrator (pathWithheld), the database provider, a backend this deployment cannot reach, or a key with no derivable path",
  })
  path: string | null;

  @ApiProperty({ enum: PATH_KINDS, nullable: true })
  pathKind: AttachmentPathKind | null;

  @ApiProperty({
    description:
      "True when the path was not disclosed because the caller is not an administrator (path and pathKind are then null); false when path and pathKind are the server's answer, which may itself be null",
  })
  pathWithheld: boolean;
}

export class DocumentLibraryItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: "receipt.pdf" })
  filename: string;

  @ApiProperty({ example: "application/pdf" })
  contentType: string;

  @ApiProperty({ description: "This file's bytes only" })
  byteSize: number;

  @ApiProperty({ nullable: true })
  originalAttachmentId: string | null;

  @ApiProperty({
    nullable: true,
    description: "The scan original's bytes; null when there is none",
  })
  originalByteSize: number | null;

  @ApiProperty({ enum: DOCUMENT_KINDS })
  documentKind: DocumentKind;

  @ApiProperty({ description: "ISO timestamp" })
  createdAt: string;

  @ApiProperty({ type: DocumentLocationDto })
  location: DocumentLocationDto;

  @ApiProperty({ type: DocumentParentDto })
  parent: DocumentParent;
}

export class DocumentLibraryPaginationDto {
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() total: number;
  @ApiProperty() totalPages: number;
  @ApiProperty() hasMore: boolean;
}

export class DocumentLibraryPageDto {
  @ApiProperty({ type: [DocumentLibraryItemDto] })
  data: DocumentLibraryItemDto[];

  @ApiProperty({ type: DocumentLibraryPaginationDto })
  pagination: DocumentLibraryPaginationDto;
}

export class DocumentCountBytesDto {
  @ApiProperty() count: number;
  @ApiProperty() bytes: number;
}

export class DocumentContentTypeTotalDto extends DocumentCountBytesDto {
  @ApiProperty() contentType: string;
}

export class DocumentParentKindTotalDto extends DocumentCountBytesDto {
  @ApiProperty({ enum: ATTACHMENT_PARENT_KINDS })
  kind: AttachmentParentKind;
}

export class DocumentStorageProviderTotalDto extends DocumentCountBytesDto {
  @ApiProperty() provider: string;
}

export class DocumentLargestDto {
  @ApiProperty() id: string;
  @ApiProperty() filename: string;
  @ApiProperty() byteSize: number;
}

/**
 * Totals over every one of the caller's rows, not the page, read in one
 * statement. A DOCUMENT is a listed (primary) file plus its scan original; a
 * FILE is every stored row. `byContentType` and `byParentKind` count documents
 * and sum their bytes, original included; `byStorageProvider` counts and sums
 * files, because an original can sit in another backend than its primary while
 * a relocation is under way. Hence:
 * `totalBytes === sum(byContentType.bytes) === sum(byParentKind.bytes) ===
 * sum(byStorageProvider.bytes)`, `totalItems === sum(byContentType.count) ===
 * sum(byParentKind.count)`, and `sum(byStorageProvider.count) === totalItems +
 * scanOriginals.count`.
 */
export class DocumentLibrarySummaryDto {
  @ApiProperty({
    description: "Listed documents; a scan original is part of its document",
  })
  totalItems: number;

  @ApiProperty({ description: "Every stored file, scan originals included" })
  totalBytes: number;

  @ApiProperty({
    type: DocumentCountBytesDto,
    description:
      "The scan originals stored behind listed documents (already inside each document's bytes)",
  })
  scanOriginals: DocumentCountBytesDto;

  @ApiProperty({
    type: [DocumentContentTypeTotalDto],
    description:
      "Documents by the listed file's content type; bytes include each one's scan original; count desc",
  })
  byContentType: DocumentContentTypeTotalDto[];

  @ApiProperty({
    type: [DocumentParentKindTotalDto],
    description:
      "Documents by what they are attached to; bytes include each one's scan original; count desc",
  })
  byParentKind: DocumentParentKindTotalDto[];

  @ApiProperty({
    type: [DocumentStorageProviderTotalDto],
    description:
      "Every stored file, scan originals counted on their own (an original can sit in another backend than its document mid-relocation); count desc",
  })
  byStorageProvider: DocumentStorageProviderTotalDto[];

  @ApiProperty({ description: "Where new uploads are stored" })
  activeStorageProvider: string;

  @ApiProperty({ type: DocumentLargestDto, nullable: true })
  largest: DocumentLargestDto | null;
}
