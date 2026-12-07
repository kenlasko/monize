import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from "class-validator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsCurrencyCode } from "../../common/validators/is-currency-code.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import { FIAT_MONEY_DECIMALS } from "../../common/round.util";

/** An empty box sent as `""` means "none", as `null` does. */
const emptyAsNull = ({ value }: { value: unknown }) =>
  value === "" ? null : value;

/** The largest cap stored; far above any cap the law has set. */
export const SUPER_CAP_MAX = 100_000_000;

/**
 * `PUT /superannuation/settings` (docs/specs/superannuation.md section 3).
 * Every field is required: the request is the whole settings row. A role
 * category is `null` when the owner counts nothing for it.
 */
export class UpdateSuperannuationSettingsDto {
  @ApiProperty({ description: "Yearly concessional contributions cap" })
  @IsMoneyAmount(FIAT_MONEY_DECIMALS)
  @Min(0)
  @Max(SUPER_CAP_MAX)
  concessionalCap: number;

  @ApiProperty({ description: "Yearly non-concessional contributions cap" })
  @IsMoneyAmount(FIAT_MONEY_DECIMALS)
  @Min(0)
  @Max(SUPER_CAP_MAX)
  nonConcessionalCap: number;

  @ApiProperty({ description: "The currency the caps are in" })
  @IsCurrencyCode()
  currencyCode: string;

  @ApiPropertyOptional({ nullable: true })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  employerCategoryId: string | null = null;

  @ApiPropertyOptional({ nullable: true })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  salarySacrificeCategoryId: string | null = null;

  @ApiPropertyOptional({ nullable: true })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  personalConcessionalCategoryId: string | null = null;

  @ApiPropertyOptional({ nullable: true })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  nonConcessionalCategoryId: string | null = null;

  @ApiPropertyOptional({ nullable: true })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  feesCategoryId: string | null = null;

  @ApiPropertyOptional({ nullable: true })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  insuranceCategoryId: string | null = null;

  @ApiPropertyOptional({ nullable: true })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  taxCategoryId: string | null = null;
}

/** `PUT /superannuation/funds/:accountId`: mark an account as a super fund. */
export class UpsertSuperannuationFundDto {
  @ApiPropertyOptional({
    nullable: true,
    description: "When the member meets a condition of release (YYYY-MM-DD)",
  })
  @Transform(emptyAsNull)
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsCalendarDate()
  preservationDate: string | null = null;
}

/** `GET /superannuation/summary`. */
export class SuperannuationSummaryQueryDto {
  @ApiPropertyOptional({
    description:
      "The calendar year the superannuation year ends in (2027 is 1 July 2026 to 30 June 2027); the current one when omitted",
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2200)
  financialYear?: number;
}
