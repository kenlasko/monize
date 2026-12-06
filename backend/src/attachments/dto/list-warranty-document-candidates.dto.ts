import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";

export const DOCUMENT_CANDIDATES_DEFAULT_LIMIT = 20;
export const DOCUMENT_CANDIDATES_MAX_LIMIT = 50;
/** A reader scrolls a list; nobody pages ten thousand documents deep. */
export const DOCUMENT_CANDIDATES_MAX_OFFSET = 10_000;

/**
 * `GET warranties/:warrantyId/attachments/candidates`: the reader's own
 * documents that "Add Existing" can put on this warranty, newest purchase
 * first. Every value is a query-string value: a repeated key arrives as an
 * array, which `@IsString` refuses and `@IsInt` refuses once `@Type` has
 * turned it into `NaN`.
 */
export class ListWarrantyDocumentCandidatesDto {
  @ApiPropertyOptional({
    maxLength: 200,
    description:
      "Matches the file name, the transaction's payee and description, and the warranty's name",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ minimum: 0, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(DOCUMENT_CANDIDATES_MAX_OFFSET)
  offset?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: DOCUMENT_CANDIDATES_MAX_LIMIT,
    default: DOCUMENT_CANDIDATES_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(DOCUMENT_CANDIDATES_MAX_LIMIT)
  limit?: number;
}
