import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import { FrequencyType } from "./create-scheduled-transaction.dto";

/** The most changes one plan holds (docs/specs/bills-what-if.md section 2). */
export const WHAT_IF_MAX_CHANGES = 50;
/** The most payments one change names, and the most a permanent change pins. */
export const WHAT_IF_MAX_SLOTS = 120;
/** The most edited payments one schedule is reviewed with (`removeOverrideIds`' bound). */
const MAX_SEEN_OVERRIDES = 500;

/** A Custom rule is not offered in the planner; every other frequency is. */
export const WHAT_IF_FREQUENCIES: readonly FrequencyType[] = Object.values(
  FrequencyType,
).filter((frequency) => frequency !== FrequencyType.CUSTOM);

const present = (_o: unknown, value: unknown): boolean =>
  value !== null && value !== "";

export class WhatIfSeenOverrideDto {
  @ApiProperty()
  @IsUUID()
  id: string;

  @ApiProperty()
  @IsDateString()
  updatedAt: string;
}

/**
 * One schedule as the person reviewed it. The apply is refused with 409 when
 * the schedule, its due date or any of its pending edited payments differs.
 */
export class WhatIfSeenScheduleDto {
  @ApiProperty()
  @IsUUID()
  id: string;

  @ApiProperty()
  @IsDateString()
  updatedAt: string;

  @ApiProperty({ description: "The due date the client saw, YYYY-MM-DD" })
  @IsCalendarDate()
  nextDueDate: string;

  @ApiProperty({ type: [WhatIfSeenOverrideDto] })
  @IsArray()
  @ArrayMaxSize(MAX_SEEN_OVERRIDES)
  @ValidateNested({ each: true })
  @Type(() => WhatIfSeenOverrideDto)
  overrides: WhatIfSeenOverrideDto[];
}

/** Another amount, another day, or a skip, for named payments of one schedule. */
export class WhatIfOccurrenceChangeDto {
  @ApiProperty()
  @IsUUID()
  scheduledTransactionId: string;

  @ApiProperty({
    description: "The recurrence slots changed, YYYY-MM-DD",
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(WHAT_IF_MAX_SLOTS)
  @IsCalendarDate({ each: true })
  slots: string[];

  @ApiProperty()
  @IsBoolean()
  skip: boolean;

  @ApiPropertyOptional({
    description: "Signed, in the account's currency; null keeps the amount",
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(present)
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  amount?: number | null;

  @ApiPropertyOptional({
    description: "Days from the slot the payment falls; null keeps its date",
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(present)
  @IsInt()
  @Min(-366)
  @Max(366)
  shiftDays?: number | null;
}

/** A permanent change of one schedule, from one of its pending slots on. */
export class WhatIfScheduleChangeDto {
  @ApiProperty()
  @IsUUID()
  scheduledTransactionId: string;

  @ApiProperty({ description: "The first slot changed, YYYY-MM-DD" })
  @IsCalendarDate()
  from: string;

  @ApiProperty()
  @IsBoolean()
  stop: boolean;

  @ApiPropertyOptional({
    description: "Signed, in the account's currency; null keeps the amount",
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(present)
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  amount?: number | null;

  @ApiPropertyOptional({
    description: "The new next due date, YYYY-MM-DD; null keeps it",
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(present)
  @IsCalendarDate()
  firstDate?: string | null;

  @ApiPropertyOptional({ enum: WHAT_IF_FREQUENCIES, nullable: true })
  @IsOptional()
  @ValidateIf(present)
  @IsIn(WHAT_IF_FREQUENCIES)
  frequency?: FrequencyType | null;
}

/**
 * A made-up item that becomes a schedule. Its `id` is the plan entry's own, and
 * the row is inserted under it, so a request sent twice creates one schedule.
 */
export class WhatIfNewScheduleDto {
  @ApiProperty()
  @IsUUID()
  id: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @SanitizeHtml()
  name: string;

  @ApiProperty()
  @IsUUID()
  accountId: string;

  @ApiPropertyOptional({
    description: "Makes it a transfer into this account",
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(present)
  @IsUUID()
  transferAccountId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf(present)
  @IsUUID()
  categoryId?: string | null;

  @ApiProperty({ description: "Signed, in the account's currency" })
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  amount: number;

  @ApiProperty({ description: "The first payment's date, YYYY-MM-DD" })
  @IsCalendarDate()
  date: string;

  @ApiProperty({ enum: WHAT_IF_FREQUENCIES })
  @IsIn(WHAT_IF_FREQUENCIES)
  frequency: FrequencyType;

  @ApiPropertyOptional({
    description: "How many payments; null repeats without an end",
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(present)
  @IsInt()
  @Min(1)
  @Max(999)
  payments?: number | null;
}

export class ApplyWhatIfDto {
  @ApiProperty({ type: [WhatIfSeenScheduleDto] })
  @IsArray()
  @ArrayMaxSize(WHAT_IF_MAX_CHANGES)
  @ValidateNested({ each: true })
  @Type(() => WhatIfSeenScheduleDto)
  seen: WhatIfSeenScheduleDto[];

  @ApiProperty({ type: [WhatIfScheduleChangeDto] })
  @IsArray()
  @ArrayMaxSize(WHAT_IF_MAX_CHANGES)
  @ValidateNested({ each: true })
  @Type(() => WhatIfScheduleChangeDto)
  scheduleChanges: WhatIfScheduleChangeDto[];

  @ApiProperty({ type: [WhatIfOccurrenceChangeDto] })
  @IsArray()
  @ArrayMaxSize(WHAT_IF_MAX_CHANGES)
  @ValidateNested({ each: true })
  @Type(() => WhatIfOccurrenceChangeDto)
  occurrenceChanges: WhatIfOccurrenceChangeDto[];

  @ApiProperty({ type: [WhatIfNewScheduleDto] })
  @IsArray()
  @ArrayMaxSize(WHAT_IF_MAX_CHANGES)
  @ValidateNested({ each: true })
  @Type(() => WhatIfNewScheduleDto)
  newSchedules: WhatIfNewScheduleDto[];
}

/** What an apply stored: the ids of the schedules it changed and created. */
export interface WhatIfApplied {
  changed: string[];
  created: string[];
}
