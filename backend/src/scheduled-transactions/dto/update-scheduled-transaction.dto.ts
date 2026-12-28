import { PartialType } from "@nestjs/mapped-types";
import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsUUID,
} from "class-validator";
import { CreateScheduledTransactionDto } from "./create-scheduled-transaction.dto";

export class UpdateScheduledTransactionDto extends PartialType(
  CreateScheduledTransactionDto,
) {
  // Update-only intent marker for the parent investment FX rate (issue #1167
  // R11-F1). The form resends the whole object, so numeric equality cannot tell
  // an explicit re-entry from a passive round-trip: when the user actually edits
  // the rate the client sets this true, and the server stamps the current
  // settlement pair even if the value equals the stored one -- honouring a rate
  // re-entered for a since-changed pair. Absent/false keeps the conservative
  // behaviour (an unchanged rate keeps its stored pair, so a stale one is still
  // caught at posting rather than re-blessed).
  @ApiPropertyOptional({
    description:
      "The supplied investmentExchangeRate is a deliberate value for the current settlement pair",
  })
  @IsOptional()
  @IsBoolean()
  investmentExchangeRateExplicit?: boolean;

  // The edited occurrences this save replaces with the schedule itself: the
  // ones the person was shown and chose to drop, never "all of them", so one
  // edited elsewhere since is kept. Removed in the update's own transaction,
  // so a refused save removes none. A delegate also needs the delete right
  // (@DelegateDeletesRowsInBody), as on the overrides' own DELETE routes.
  @ApiPropertyOptional({
    description:
      "Ids of this schedule's occurrence overrides to remove with the update",
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  removeOverrideIds?: string[];
}
