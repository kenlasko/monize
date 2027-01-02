import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsOptional } from "class-validator";

/**
 * `POST /bank-sync/accounts/:id/preview`. The body is optional. A SimpleFIN
 * preview reuses a download of the last 24 hours when one covers the account
 * (issue #3134), or the one kept while rows of the account wait for a decision
 * (issue #3491); `refresh: true` is the person asking to download again.
 */
export class PreviewBankSyncAccountDto {
  @ApiPropertyOptional({
    description:
      "Download the bank's data again instead of reusing a stored SimpleFIN download",
  })
  @IsOptional()
  @IsBoolean()
  refresh?: boolean;
}
