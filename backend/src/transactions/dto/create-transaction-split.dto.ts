import {
  ArrayMaxSize,
  IsString,
  IsOptional,
  IsUUID,
  IsArray,
  IsEnum,
  ValidateNested,
  ValidateIf,
  MaxLength,
  Min,
  Max,
} from "class-validator";
import { Transform, Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { InvestmentAction } from "../../securities/entities/investment-transaction.entity";
import { SplitKind } from "../entities/split-kind.enum";
import { TRANSACTION_NOTE_MAX_LENGTH } from "../../common/transaction-note";
import { IsFxRate } from "../../common/validators/is-fx-rate.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import { IsShareQuantity } from "../../common/validators/is-share-quantity.validator";
import { InvestmentChargeLineDto } from "../../securities/dto/investment-charge-line.dto";
import { MAX_INVESTMENT_CHARGE_LINES } from "../../securities/investment-charges.util";

export class InvestmentSplitDto {
  @ApiProperty({ enum: InvestmentAction, description: "Investment action" })
  @IsEnum(InvestmentAction)
  action: InvestmentAction;

  @ApiPropertyOptional({
    nullable: true,
    format: "uuid",
    description:
      "The brokerage account this line trades in. Omitted or null, it is the brokerage linked to the split's own account, which only an investment cash account has; required on any other account. Lines of one split may name different ones.",
  })
  @Transform(({ value }) =>
    typeof value === "string" ? value.toLowerCase() : value,
  )
  @IsOptional()
  @IsUUID()
  brokerageAccountId?: string | null;

  @ApiPropertyOptional({ description: "Security ID for the action" })
  @IsOptional()
  @IsUUID()
  securityId?: string;

  @ApiPropertyOptional({ description: "Number of shares" })
  @IsOptional()
  @IsShareQuantity()
  @Min(0)
  quantity?: number;

  @ApiPropertyOptional({ description: "Price per share" })
  @IsOptional()
  @IsMoneyAmount(6)
  @Min(0)
  price?: number;

  @ApiPropertyOptional({ description: "Commission or fee", default: 0 })
  @IsOptional()
  @IsMoneyAmount(4)
  @Min(0)
  commission?: number;

  @ApiPropertyOptional({
    description:
      "Exchange rate from security currency into the parent transaction's cash account currency. Defaults to 1 / market rate when omitted.",
  })
  @IsOptional()
  // Positive and representable at the rate column's ten places (1e-10).
  @IsFxRate()
  exchangeRate?: number;

  // Currency pair the supplied `exchangeRate` was resolved for (issue #1167).
  // A scheduled-post round-trip carries these so the server can tell a rate that
  // still belongs to the current settlement pair from a stale one whose currency
  // has since changed -- without them a resent scheduled scalar is re-resolved,
  // never trusted (the same rule the stored-split and override paths follow).
  @ApiPropertyOptional({
    description: "Currency the exchangeRate converts FROM (security currency)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  exchangeRateFromCurrency?: string;

  @ApiPropertyOptional({
    description:
      "Currency the exchangeRate converts TO (cash account currency)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  exchangeRateToCurrency?: string;

  @ApiPropertyOptional({ description: "Description of the action" })
  @IsOptional()
  @IsString()
  @MaxLength(TRANSACTION_NOTE_MAX_LENGTH)
  @SanitizeHtml()
  description?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description:
      "The bond series (bond instrument id) of a program-linked security; inferred from the parent date when omitted for an acquisition.",
  })
  @Transform(({ value }) =>
    typeof value === "string" ? value.toLowerCase() : value,
  )
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== undefined)
  @IsUUID()
  bondInstrumentId?: string | null;
}

/**
 * The investment line of a split transaction, and of a scheduled split's
 * template: the shared payload plus its fees and taxes and its income category
 * (`docs/specs/investment-charges.md` sections 2.4 and 7.4). A separate class
 * because the Post and override dialogs share `InvestmentSplitDto` and do not
 * edit an occurrence's lines (section 7.4): a field they accepted and dropped
 * would lose what the person typed.
 */
export class TransactionInvestmentSplitDto extends InvestmentSplitDto {
  @ApiPropertyOptional({
    type: [InvestmentChargeLineDto],
    description:
      "The line's fees and taxes. Stated, they replace the lines the row held, in order, and `commission` is their sum (sent beside them it must equal it). Omitted, `commission` alone is resolved against the lines the row held: unchanged keeps them, changed resizes a single line or is refused across several. A cash distribution's split amount is its gross less these charges.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INVESTMENT_CHARGE_LINES)
  @ValidateNested({ each: true })
  @Type(() => InvestmentChargeLineDto)
  charges?: InvestmentChargeLineDto[];

  @ApiPropertyOptional({
    nullable: true,
    format: "uuid",
    description:
      "One of your own Income categories, for a distribution (DIVIDEND, INTEREST, CAPITAL_GAIN, REINVEST and their refinements). Null clears it; omitted keeps the one the line held. Refused on any other action. The split line itself still holds no category.",
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsUUID()
  incomeCategoryId?: string | null;
}

export class CreateTransactionSplitDto {
  @ApiPropertyOptional({
    enum: SplitKind,
    description:
      "Discriminator. If omitted, inferred from which of categoryId/transferAccountId/investment is set.",
  })
  @IsOptional()
  @IsEnum(SplitKind)
  splitKind?: SplitKind;

  @ApiPropertyOptional({
    description:
      "Category ID for this split (mutually exclusive with transferAccountId/investment)",
  })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    description:
      "Target account ID for transfer split (mutually exclusive with categoryId/investment)",
  })
  @IsOptional()
  @IsUUID()
  transferAccountId?: string;

  @ApiPropertyOptional({
    description:
      "Embedded investment action (mutually exclusive with categoryId/transferAccountId). The split's amount must equal the cash impact of this action.",
    type: TransactionInvestmentSplitDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => TransactionInvestmentSplitDto)
  investment?: TransactionInvestmentSplitDto;

  @ApiProperty({
    description:
      "Amount for this split. Signed: a line may oppose the parent's sign " +
      "(a withholding under a net paycheck, a refund under a charge), and " +
      "the signed sum of all lines must equal the parent amount.",
  })
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  amount: number;

  @ApiPropertyOptional({
    description:
      "Transfer splits only: the amount that arrives in the target account, " +
      "in the target account's currency, unsigned (the counterpart takes the " +
      "opposite sign of `amount`). Honoured for a cross-currency pair, where " +
      "it records the bank's actual settlement and its implied rate; must " +
      "equal the split amount for a same-currency pair. When omitted, the " +
      "counterpart is converted at the market rate for the transaction date.",
  })
  @IsOptional()
  @IsMoneyAmount()
  @Min(0)
  @Max(999999999999)
  transferTargetAmount?: number;

  @ApiPropertyOptional({ description: "Memo/note for this split" })
  @IsOptional()
  @IsString()
  @MaxLength(TRANSACTION_NOTE_MAX_LENGTH)
  @SanitizeHtml()
  memo?: string;

  @ApiPropertyOptional({
    description:
      "Tag IDs to assign to this split (cumulative with parent transaction tags)",
  })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  tagIds?: string[];
}
