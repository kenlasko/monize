import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import {
  TERM_DEPOSIT_MAX_ANNUAL_RATE,
  TermDepositCompounding,
  TermDepositDayCount,
  TermDepositPaymentDay,
  TermDepositPaymentFrequency,
} from "../entities/term-deposit.entity";

const notBlank = (_object: unknown, value: unknown) =>
  value !== null && value !== "";

/**
 * The contract terms of a GIC held as a security
 * (`docs/specs/term-deposits.md` section 4). Every term is optional: absent
 * leaves the stored one, null or blank clears it. `principal` and `closedOn`
 * belong to a deposit held as an account, so a request naming one is refused.
 */
export class TermDepositTermsDto {
  @ApiProperty({
    description: "The term this one renews, one of your own",
    required: false,
    nullable: true,
    format: "uuid",
  })
  @Transform(({ value }) =>
    typeof value === "string" ? value.toLowerCase() : value,
  )
  @IsOptional()
  @ValidateIf(notBlank)
  @IsUUID()
  previousId?: string | null;

  @ApiProperty({ required: false, nullable: true, maxLength: 100 })
  @IsOptional()
  @ValidateIf(notBlank)
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  contractNumber?: string | null;

  @ApiProperty({
    example: 3.5,
    description: "Percent a year: 3.5 is 3.5%",
    required: false,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(notBlank)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 4 })
  @Min(0)
  @Max(TERM_DEPOSIT_MAX_ANNUAL_RATE)
  annualRate?: number | null;

  @ApiProperty({
    example: "2025-09-24",
    description: "The first day that earns interest",
    required: false,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(notBlank)
  @IsCalendarDate()
  issueDate?: string | null;

  @ApiProperty({
    example: "2026-09-24",
    description: "After the issue date; this day earns nothing",
    required: false,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(notBlank)
  @IsCalendarDate()
  maturityDate?: string | null;

  @ApiProperty({
    enum: TermDepositPaymentFrequency,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(notBlank)
  @IsIn(Object.values(TermDepositPaymentFrequency))
  paymentFrequency?: TermDepositPaymentFrequency | null;

  @ApiProperty({
    enum: TermDepositPaymentDay,
    description: "Only when interest is paid during the term",
    required: false,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(notBlank)
  @IsIn(Object.values(TermDepositPaymentDay))
  paymentDay?: TermDepositPaymentDay | null;

  @ApiProperty({
    enum: TermDepositCompounding,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(notBlank)
  @IsIn(Object.values(TermDepositCompounding))
  compounding?: TermDepositCompounding | null;

  @ApiProperty({
    enum: TermDepositDayCount,
    description: "Null when the contract does not state it",
    required: false,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf(notBlank)
  @IsIn(Object.values(TermDepositDayCount))
  dayCount?: TermDepositDayCount | null;
}
