import { IsString, Matches, MaxLength, ValidateIf } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

/** `TRANSACTION_REVISION_SQL`'s output: `updated_at` to the microsecond. */
export const TRANSACTION_REVISION_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/;

export class UnsplitCashLegDto {
  @ApiProperty({
    description:
      "The `revision` the preview (GET /transactions/:id/unsplit-cash-leg) answered. The un-split is refused with 409 when the transaction changed since, so it never removes lines the person was not shown. null when the preview answered null.",
    type: String,
    nullable: true,
    example: "2026-12-07T14:03:12.749123",
  })
  @ValidateIf((o) => o.expectedRevision !== null)
  @IsString()
  @MaxLength(32)
  @Matches(TRANSACTION_REVISION_PATTERN)
  expectedRevision: string | null;
}
