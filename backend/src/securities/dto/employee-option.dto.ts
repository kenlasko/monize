import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import { IsFxRate } from "../../common/validators/is-fx-rate.validator";
import { IsShareQuantity } from "../../common/validators/is-share-quantity.validator";

/**
 * The employee option routes of `SecuritiesController`
 * (`docs/specs/stock-options.md` sections 6.4 and 8). Amounts are in the
 * grant's currency (the security's), counts in option units (contract size 1).
 */

/** The largest count of options or shares one request names. */
const MAX_OPTION_UNITS = 1_000_000_000;
/** The largest per-unit price one request names. */
const MAX_UNIT_PRICE = 1_000_000_000;

export class EmployeeOptionSummaryQueryDto {
  @ApiPropertyOptional({
    example: "2026-12-20",
    description: "The day to count as of; the person's today when omitted.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsCalendarDate()
  asOf?: string;
}

export class EmployeeOptionVestingDto {
  @ApiProperty({
    description: "Months after the grant date of the first tranche (0-120).",
  })
  @IsInt()
  @Min(0)
  @Max(120)
  firstVestMonths: number;

  @ApiProperty({
    description:
      "Percentage of the grant the first tranche vests, above 0 up to 100.",
  })
  // Ten places: a monthly tranche of 75% over 36 months is 2.0833333333.
  @IsNumber({ maxDecimalPlaces: 10 })
  @Min(0.0000000001)
  @Max(100)
  firstVestPercent: number;

  @ApiProperty({
    description:
      "Percentage each later tranche vests (0-100); 0 only when the first tranche is 100.",
  })
  @IsNumber({ maxDecimalPlaces: 10 })
  @Min(0)
  @Max(100)
  nextVestPercent: number;

  @ApiProperty({
    description:
      "Months between later tranches (1-120): 1 monthly, 3 quarterly, 12 yearly.",
  })
  @IsInt()
  @Min(1)
  @Max(120)
  nextVestPeriodMonths: number;
}

export class CreateEmployeeOptionGrantDto {
  @ApiProperty({
    description: "The investment account the grant's rows live in.",
  })
  @IsUUID()
  accountId: string;

  @ApiProperty({ example: "Acme 2026 grant" })
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  name: string;

  @ApiPropertyOptional({
    description: "Defaults to the underlying's symbol followed by ESO.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsString()
  @MaxLength(20)
  @SanitizeHtml()
  symbol?: string;

  @ApiProperty({ description: "The company stock the options are on." })
  @IsUUID()
  underlyingSecurityId: string;

  @ApiProperty({ example: "2026-03-15" })
  @IsCalendarDate()
  grantDate: string;

  @ApiProperty({ description: "Options granted, whole units." })
  @IsInt()
  @Min(1)
  @Max(MAX_OPTION_UNITS)
  quantity: number;

  @ApiProperty({ description: "Per option, in the underlying's currency." })
  @IsMoneyAmount(10)
  @Min(0.0000000001)
  @Max(MAX_UNIT_PRICE)
  strikePrice: number;

  @ApiProperty({ example: "2036-03-15", description: "After the grant date." })
  @IsCalendarDate()
  expirationDate: string;

  @ApiProperty({ enum: ["NSO", "ISO"] })
  @IsIn(["NSO", "ISO"])
  taxKind: "NSO" | "ISO";

  @ApiProperty({ type: EmployeeOptionVestingDto })
  @ValidateNested()
  @Type(() => EmployeeOptionVestingDto)
  vesting: EmployeeOptionVestingDto;
}

export class EmployeeOptionExerciseDto {
  @ApiProperty({ description: "The account holding the grant's rows." })
  @IsUUID()
  accountId: string;

  @ApiProperty({ example: "2026-12-20" })
  @IsCalendarDate()
  transactionDate: string;

  @ApiProperty({
    description:
      "Options exercised: at most the vested outstanding on the date.",
  })
  @IsShareQuantity()
  @Min(0.00000001)
  @Max(MAX_OPTION_UNITS)
  quantity: number;

  @ApiProperty({ enum: ["HOLD", "SAME_DAY_SALE", "SELL_TO_COVER"] })
  @IsIn(["HOLD", "SAME_DAY_SALE", "SELL_TO_COVER"])
  form: "HOLD" | "SAME_DAY_SALE" | "SELL_TO_COVER";

  @ApiProperty({ description: "The underlying's price on the day." })
  @IsMoneyAmount(10)
  @Min(0.0000000001)
  @Max(MAX_UNIT_PRICE)
  marketPrice: number;

  @ApiPropertyOptional({
    description:
      "The investment account the shares land in; accountId when omitted.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  settlementAccountId?: string;

  @ApiPropertyOptional({
    description:
      "The cash side, as for a BUY or SELL; the settlement account's cash when omitted.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  fundingAccountId?: string;

  @ApiPropertyOptional({
    description:
      "The rate from the company stock's currency into the cash account's, for every leg, as on a BUY or SELL; the market rate on the date when omitted.",
  })
  @IsOptional()
  @IsFxRate()
  exchangeRate?: number;

  @ApiPropertyOptional({
    description: "On the BUY for HOLD, on the SELL otherwise.",
  })
  @IsOptional()
  @IsMoneyAmount(4)
  @Min(0)
  @Max(MAX_UNIT_PRICE)
  commission?: number;

  @ApiPropertyOptional({
    description: "SAME_DAY_SALE and SELL_TO_COVER; marketPrice when omitted.",
  })
  @IsOptional()
  @IsMoneyAmount(10)
  @Min(0.0000000001)
  @Max(MAX_UNIT_PRICE)
  salePrice?: number;

  @ApiPropertyOptional({
    description:
      "SELL_TO_COVER only; enough to cover the strike, fees and withholding when omitted.",
  })
  @IsOptional()
  @IsShareQuantity()
  @Min(0.00000001)
  @Max(MAX_OPTION_UNITS)
  sharesSold?: number;

  @ApiPropertyOptional({ description: "SELL_TO_COVER only." })
  @IsOptional()
  @IsMoneyAmount(4)
  @Min(0)
  @Max(MAX_UNIT_PRICE)
  withholdingAmount?: number;

  @ApiPropertyOptional({
    description:
      "SELL_TO_COVER with a withholding: an Expense category of yours.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  withholdingCategoryId?: string;
}
