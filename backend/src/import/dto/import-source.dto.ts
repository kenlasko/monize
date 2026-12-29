import { ApiProperty } from "@nestjs/swagger";
import { ParsedQifResponseDto } from "./import.dto";

/** What a remembered account is good for now. */
export const REMEMBERED_SOURCE_STATUSES = [
  "ok",
  "closed",
  "unavailable",
] as const;

/** A bank account whose OFX statements were confirmed to go to an account. */
export class RememberedImportSourceDto {
  @ApiProperty()
  id: string;

  @ApiProperty({
    description:
      "The bank account as an opaque key; equal to a statement's sourceKey when the statement is of this bank account",
  })
  sourceKey: string;

  @ApiProperty({ description: "The bank account's last four characters" })
  accountMasked: string;

  @ApiProperty({ description: "The Monize account its statements go to" })
  accountId: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "Null when the account cannot be read any more",
  })
  accountName: string | null;

  @ApiProperty({
    enum: REMEMBERED_SOURCE_STATUSES,
    description:
      "ok; closed (the account takes no import until it is reopened); unavailable (it cannot be read, or holds investments)",
  })
  status: (typeof REMEMBERED_SOURCE_STATUSES)[number];
}

/** One statement of an OFX file. */
export class ParsedOfxStatementDto extends ParsedQifResponseDto {
  @ApiProperty({
    description:
      "The statement's 0-based position in the file, which the import and the duplicate check take as statementIndex",
  })
  statementIndex: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The bank's name for itself, when the file has one",
  })
  institution: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The bank account's last four characters; null when the file does not identify the account",
  })
  accountMasked: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The bank account as an opaque key, the same in every download of it; null when the file does not identify the account",
  })
  sourceKey: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The statement's currency; null when the file does not say",
  })
  currencyCode: string | null;
}

/**
 * The file as a whole (the inherited fields), and each statement in it. A file
 * of several statements is imported one statement at a time.
 */
export class ParsedOfxResponseDto extends ParsedQifResponseDto {
  @ApiProperty({ type: [ParsedOfxStatementDto] })
  statements: ParsedOfxStatementDto[];

  @ApiProperty({
    description:
      "Investment statements in the file with no cash rows, which are left out",
  })
  investmentStatements: number;

  @ApiProperty({
    type: [RememberedImportSourceDto],
    description: "Every bank account the user has a remembered account for",
  })
  rememberedSources: RememberedImportSourceDto[];
}
