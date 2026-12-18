import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { PAGINATION_MAX_PAGE } from "../../common/dto/pagination-query.dto";
import {
  ATTACHMENT_PARENT_KINDS,
  type AttachmentParentKind,
} from "../attachment-parent";

export const DOCUMENT_LIBRARY_DEFAULT_LIMIT = 25;
export const DOCUMENT_LIBRARY_MAX_LIMIT = 100;
export const DOCUMENT_LIBRARY_SEARCH_MAX_LENGTH = 200;

export const DOCUMENT_LIBRARY_SORTS = [
  "createdAt",
  "filename",
  "byteSize",
  "contentType",
] as const;
export type DocumentLibrarySort = (typeof DOCUMENT_LIBRARY_SORTS)[number];

export const DOCUMENT_LIBRARY_ORDERS = ["asc", "desc"] as const;
export type DocumentLibraryOrder = (typeof DOCUMENT_LIBRARY_ORDERS)[number];

/**
 * `GET attachments`: one page of the caller's documents (Settings >
 * Documents). Every value arrives as query-string text: a repeated key is an
 * array, which `@IsString` and `@IsIn` refuse and `@IsInt` refuses once `@Type`
 * has turned it into `NaN`.
 *
 * Its own page bounds rather than `PaginationQueryDto`'s: each row carries up
 * to eleven joins' worth of labels, so a page stops at a hundred.
 */
export class ListDocumentLibraryDto {
  @ApiPropertyOptional({
    description: "1-based page number",
    minimum: 1,
    maximum: PAGINATION_MAX_PAGE,
    default: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGINATION_MAX_PAGE)
  page?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: DOCUMENT_LIBRARY_MAX_LIMIT,
    default: DOCUMENT_LIBRARY_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(DOCUMENT_LIBRARY_MAX_LIMIT)
  limit?: number;

  @ApiPropertyOptional({
    enum: ATTACHMENT_PARENT_KINDS,
    description: "Only documents attached to this kind of record",
  })
  @IsOptional()
  @IsIn(ATTACHMENT_PARENT_KINDS)
  parentKind?: AttachmentParentKind;

  @ApiPropertyOptional({
    maxLength: DOCUMENT_LIBRARY_SEARCH_MAX_LENGTH,
    description: "Case-insensitive text the file name contains",
  })
  @IsOptional()
  @IsString()
  @MaxLength(DOCUMENT_LIBRARY_SEARCH_MAX_LENGTH)
  search?: string;

  @ApiPropertyOptional({ enum: DOCUMENT_LIBRARY_SORTS, default: "createdAt" })
  @IsOptional()
  @IsIn(DOCUMENT_LIBRARY_SORTS)
  sort?: DocumentLibrarySort;

  @ApiPropertyOptional({ enum: DOCUMENT_LIBRARY_ORDERS, default: "desc" })
  @IsOptional()
  @IsIn(DOCUMENT_LIBRARY_ORDERS)
  order?: DocumentLibraryOrder;
}
