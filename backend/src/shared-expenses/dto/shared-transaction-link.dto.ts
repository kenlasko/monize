import { Type } from "class-transformer";
import {
  IsInt,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";

export class LinkSharedTransactionDto {
  @IsUUID() transactionId: string;
}

class SharedLinkCandidatesDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(200)
  search?: string;
  /** Defaults to 60 days before the record, or before an earlier `endDate`. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsCalendarDate()
  startDate?: string;
  /** Defaults to 60 days after the record, or after a later `startDate`. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsCalendarDate()
  endDate?: string;
  @ValidateIf((_object, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  offset?: number;
}

export class SharedTransactionCandidatesDto extends SharedLinkCandidatesDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  accountId?: string;
}

export class SharedEntryCandidatesDto extends SharedLinkCandidatesDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  groupId?: string;
}
