import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { sanitizedTrimmed } from "../../categories/dto/create-category-group.dto";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsCurrencyCode } from "../../common/validators/is-currency-code.validator";
import { sanitizedTrimmedOrNull } from "../../tax-forms/dto/create-tax-form.dto";
import {
  RETIREMENT_PLAN_TAX_TREATMENTS,
  type RetirementPlanTaxTreatment,
} from "../entities/retirement-plan-kind.entity";
import {
  RETIREMENT_PLAN_ROOM_MODES,
  type RetirementPlanRoomMode,
} from "../entities/retirement-plan-limit.entity";
import {
  MAX_RETIREMENT_PLAN_ACCOUNTS,
  MAX_RETIREMENT_PLAN_KINDS,
  MAX_RETIREMENT_PLAN_LIMITS,
  RETIREMENT_PLAN_NAME_MAX,
  RETIREMENT_PLAN_TAX_FORM_COPY_MAX,
} from "../retirement-plan-limits";

/** An empty string clears a nullable field, as `null` does. */
const emptyAsNull = ({ value }: { value: unknown }) =>
  value === "" ? null : value;

/**
 * An id in its one spelling (lower case) before anything compares it.
 * `@IsUUID()` accepts upper case and PostgreSQL matches it, but the service
 * compares the ids it was sent with the lowercase ids it reads back, so an
 * uppercase id would be refused as not found.
 */
export const lowercaseId = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.toLowerCase() : value;

/** A nullable id: an empty string clears it, as `null` does; else lower case. */
const emptyAsNullLowercaseId = ({ value }: { value: unknown }) =>
  lowercaseId({ value: emptyAsNull({ value }) });

/** A present value, for `@ValidateIf` beside `@IsOptional()`. */
const hasValue = (_o: unknown, value: unknown) =>
  value !== null && value !== "" && value !== undefined;

/**
 * Sent at all, for `@ValidateIf` in place of `@IsOptional()` on a field whose
 * column or list is NOT NULL: absent means "the default" or "unchanged", and
 * `null` meets the field's validators and is refused with a 400, rather than
 * reaching a lookup or a write (`@IsOptional()` would let it through).
 */
const isSent = (_o: unknown, value: unknown) => value !== undefined;

/**
 * One account a plan holds (spec section 6.2). Naming either half of an
 * investment pair names the pair: the service stores both halves with these
 * dates.
 */
export class RetirementPlanAccountDto {
  @ApiProperty({ format: "uuid" })
  @Transform(lowercaseId)
  @IsUUID()
  accountId: string;

  @ApiPropertyOptional({
    example: "2020-01-01",
    nullable: true,
    description: "The first day the account is in the plan; null is open",
  })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf(hasValue)
  @IsCalendarDate({
    message: "validFrom must be a real YYYY-MM-DD calendar date",
  })
  validFrom?: string | null;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description: "The last day the account is in the plan; null is open",
  })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf(hasValue)
  @IsCalendarDate({
    message: "validTo must be a real YYYY-MM-DD calendar date",
  })
  validTo?: string | null;
}

/**
 * One limit of a plan (spec section 6.3). With an `id` it updates that limit
 * in place, keeping its yearly figures; without one it is a new limit. Its
 * place in the list is its position.
 */
export class RetirementPlanLimitDto {
  @ApiPropertyOptional({
    format: "uuid",
    description: "A limit of this plan, to update in place",
  })
  @Transform(lowercaseId)
  @ValidateIf(isSent)
  @IsUUID()
  id?: string;

  @ApiProperty({ maxLength: RETIREMENT_PLAN_NAME_MAX })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(RETIREMENT_PLAN_NAME_MAX)
  name: string;

  @ApiProperty({ enum: RETIREMENT_PLAN_ROOM_MODES, default: "TOTAL" })
  @IsIn(RETIREMENT_PLAN_ROOM_MODES)
  roomMode: RetirementPlanRoomMode;
}

/**
 * One contribution kind (spec section 6.4). With an `id` it updates that kind
 * in place; without one it is a new kind. Its place in the list is its
 * position, the order kinds are tried in.
 */
export class RetirementPlanKindDto {
  @ApiPropertyOptional({
    format: "uuid",
    description: "A kind of this plan, to update in place",
  })
  @Transform(lowercaseId)
  @ValidateIf(isSent)
  @IsUUID()
  id?: string;

  @ApiProperty({ maxLength: RETIREMENT_PLAN_NAME_MAX })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(RETIREMENT_PLAN_NAME_MAX)
  name: string;

  @ApiProperty({
    nullable: true,
    description:
      "The limit this kind uses, by its index in the request's `limits`, or in the stored limits in position order when `limits` is not sent; null uses none",
  })
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_RETIREMENT_PLAN_LIMITS - 1)
  limitIndex: number | null;

  @ApiPropertyOptional({
    format: "uuid",
    nullable: true,
    description: "Rows of this category or any descendant",
  })
  @Transform(emptyAsNullLowercaseId)
  @IsOptional()
  @ValidateIf(hasValue)
  @IsUUID()
  categoryId?: string | null;

  @ApiPropertyOptional({ format: "uuid", nullable: true })
  @Transform(emptyAsNullLowercaseId)
  @IsOptional()
  @ValidateIf(hasValue)
  @IsUUID()
  payeeId?: string | null;

  @ApiProperty({
    description: "Every transfer into a plan account from outside the plan",
  })
  @IsBoolean()
  matchTransfersIn: boolean;

  @ApiPropertyOptional({
    enum: RETIREMENT_PLAN_TAX_TREATMENTS,
    nullable: true,
    description: "Null leaves the kind's rows under their categories",
  })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf(hasValue)
  @IsIn(RETIREMENT_PLAN_TAX_TREATMENTS)
  taxTreatment?: RetirementPlanTaxTreatment | null;

  @ApiPropertyOptional({ format: "uuid", nullable: true })
  @Transform(emptyAsNullLowercaseId)
  @IsOptional()
  @ValidateIf(hasValue)
  @IsUUID()
  taxFormId?: string | null;

  @ApiPropertyOptional({
    format: "uuid",
    nullable: true,
    description: "A line of taxFormId",
  })
  @Transform(emptyAsNullLowercaseId)
  @IsOptional()
  @ValidateIf(hasValue)
  @IsUUID()
  taxFormLineId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: RETIREMENT_PLAN_TAX_FORM_COPY_MAX,
    description: 'Which copy of the form, such as "2"; empty is no copy',
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(RETIREMENT_PLAN_TAX_FORM_COPY_MAX)
  taxFormCopy?: string | null;
}

/**
 * `POST /retirement-plans` (spec section 6.7): one plan with its accounts,
 * limits and kinds, written in one transaction. No `userId`: the owner is the
 * JWT's. Every id is checked against that owner by the service.
 */
export class CreateRetirementPlanDto {
  @ApiProperty({ example: "Ken's RRSP", maxLength: RETIREMENT_PLAN_NAME_MAX })
  @Transform(sanitizedTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(RETIREMENT_PLAN_NAME_MAX)
  name: string;

  @ApiPropertyOptional({
    example: "Ken",
    nullable: true,
    maxLength: RETIREMENT_PLAN_NAME_MAX,
  })
  @Transform(sanitizedTrimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(RETIREMENT_PLAN_NAME_MAX)
  holderName?: string | null;

  @ApiProperty({ example: "CAD" })
  @IsCurrencyCode()
  currencyCode: string;

  @ApiPropertyOptional({ example: 3, minimum: 1, maximum: 12, default: 12 })
  @ValidateIf(isSent)
  @IsInt()
  @Min(1)
  @Max(12)
  deadlineMonth?: number;

  @ApiPropertyOptional({
    example: 1,
    minimum: 1,
    maximum: 31,
    default: 31,
    description: "Clamped to the month's length when a deadline is derived",
  })
  @ValidateIf(isSent)
  @IsInt()
  @Min(1)
  @Max(31)
  deadlineDay?: number;

  @ApiPropertyOptional({
    enum: [0, 1],
    default: 0,
    description:
      "0: year N's deadline falls in calendar year N; 1: in year N + 1",
  })
  @ValidateIf(isSent)
  @IsIn([0, 1])
  deadlineYearOffset?: 0 | 1;

  @ApiPropertyOptional({
    type: [RetirementPlanAccountDto],
    maxItems: MAX_RETIREMENT_PLAN_ACCOUNTS,
    description: "Replaces the stored list when sent",
  })
  @ValidateIf(isSent)
  @IsArray()
  @ArrayMaxSize(MAX_RETIREMENT_PLAN_ACCOUNTS)
  @ValidateNested({ each: true })
  @Type(() => RetirementPlanAccountDto)
  accounts?: RetirementPlanAccountDto[];

  @ApiPropertyOptional({
    type: [RetirementPlanLimitDto],
    maxItems: MAX_RETIREMENT_PLAN_LIMITS,
    description:
      'Replaces the stored list when sent; at least one. A new plan sent without it gets one limit, "Contribution limit"',
  })
  @ValidateIf(isSent)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_RETIREMENT_PLAN_LIMITS)
  @ValidateNested({ each: true })
  @Type(() => RetirementPlanLimitDto)
  limits?: RetirementPlanLimitDto[];

  @ApiPropertyOptional({
    type: [RetirementPlanKindDto],
    maxItems: MAX_RETIREMENT_PLAN_KINDS,
    description: "Replaces the stored list when sent, in the order tried",
  })
  @ValidateIf(isSent)
  @IsArray()
  @ArrayMaxSize(MAX_RETIREMENT_PLAN_KINDS)
  @ValidateNested({ each: true })
  @Type(() => RetirementPlanKindDto)
  kinds?: RetirementPlanKindDto[];
}

/**
 * `PATCH /retirement-plans/:id`: any subset of the create fields. A list that
 * is sent replaces the stored one (limits and kinds with an `id` are updated
 * in place); a list not sent is untouched.
 *
 * `skipNullProperties: false`, as `UpdateWarrantyDto`: an inherited field is
 * optional for an absent value only, so `null` still meets its validators.
 * `holderName` carries its own `@IsOptional()` and takes `null` as "clear
 * it"; `name`, `currencyCode`, the deadline fields and the three lists are
 * NOT NULL and refuse it with a 400.
 */
export class UpdateRetirementPlanDto extends PartialType(
  CreateRetirementPlanDto,
  { skipNullProperties: false },
) {}
