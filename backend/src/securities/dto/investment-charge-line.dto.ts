import { ApiProperty } from "@nestjs/swagger";
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import { InvestmentChargeKind } from "../entities/investment-transaction-charge.entity";
import { INVESTMENT_CHARGE_MEMO_MAX_LENGTH } from "../investment-charges.util";

/**
 * One fee or tax of an investment transaction, as a request states it
 * (`docs/specs/investment-charges.md` section 7.1).
 */
export class InvestmentChargeLineDto {
  @ApiProperty({ enum: InvestmentChargeKind })
  @IsEnum(InvestmentChargeKind)
  kind: InvestmentChargeKind;

  @ApiProperty({
    example: 4.95,
    description:
      "The charge, in the security's currency. Zero is accepted: it states nothing about the money and may carry a category.",
  })
  @IsMoneyAmount(4)
  @Min(0)
  amount: number;

  @ApiProperty({
    required: false,
    nullable: true,
    format: "uuid",
    description: "One of your own Expense categories.",
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsUUID()
  categoryId?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsString()
  @MaxLength(INVESTMENT_CHARGE_MEMO_MAX_LENGTH)
  @SanitizeHtml()
  memo?: string | null;
}
