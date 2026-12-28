import { ApiProperty } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  ValidateNested,
  IsString,
  IsEnum,
  IsOptional,
  IsUUID,
  ValidateIf,
  IsDateString,
  Min,
  MaxLength,
} from "class-validator";
import { InvestmentAction } from "../entities/investment-transaction.entity";
import { TransactionStatus } from "../../transactions/entities/transaction.entity";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { TRANSACTION_NOTE_MAX_LENGTH } from "../../common/transaction-note";
import { IsFxRate } from "../../common/validators/is-fx-rate.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import { IsShareQuantity } from "../../common/validators/is-share-quantity.validator";
import { MAX_INVESTMENT_CHARGE_LINES } from "../investment-charges.util";
import { InvestmentChargeLineDto } from "./investment-charge-line.dto";

export class CreateInvestmentTransactionDto {
  @ApiProperty()
  @IsUUID()
  accountId: string;

  @ApiProperty({ enum: InvestmentAction })
  @IsEnum(InvestmentAction)
  action: InvestmentAction;

  @ApiProperty()
  @IsDateString()
  transactionDate: string;

  @ApiProperty({
    required: false,
    description: "Security ID for buy/sell transactions",
  })
  @IsOptional()
  @IsUUID()
  securityId?: string;

  @ApiProperty({
    required: false,
    description: "Account where funds come from (BUY) or go to (SELL)",
  })
  @IsOptional()
  @IsUUID()
  fundingAccountId?: string;

  @ApiProperty({
    required: false,
    format: "uuid",
    description:
      "EXERCISE and ASSIGNMENT only: the investment account the stock trade settles in. Defaults to accountId. Refused on any other action.",
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsUUID()
  settlementAccountId?: string | null;

  @ApiProperty({ required: false, description: "Number of shares" })
  @IsOptional()
  @IsShareQuantity()
  @Min(0)
  quantity?: number;

  @ApiProperty({ required: false, description: "Price per share" })
  @IsOptional()
  @IsMoneyAmount(10)
  @Min(0)
  price?: number;

  @ApiProperty({
    required: false,
    description:
      "Executed total in the security's currency, fees and taxes included on a buy and deducted on a sell and on a cash distribution (where it is the net deposited). Supplied, it is the fact: it is stored as given and the per-share price is derived from it. Omitted, the total is derived from the price.",
  })
  @IsOptional()
  @IsMoneyAmount(4)
  @Min(0)
  totalAmount?: number;

  @ApiProperty({
    required: false,
    description:
      "The legacy single figure for the fees and taxes. Sent beside `charges` it must equal their sum. Sent alone and changed, it becomes one uncategorized fee line, resizes the row's only line, or is refused when the row has several lines.",
    default: 0,
  })
  @IsOptional()
  @IsMoneyAmount(4)
  @Min(0)
  commission?: number;

  @ApiProperty({
    required: false,
    type: [InvestmentChargeLineDto],
    description:
      "The transaction's fees and taxes. On an update the array replaces the stored lines, in order; omitted, the lines are left alone; empty, they are removed. The commission is their sum. Refused on an action that takes none (SPLIT, ADD_SHARES, REMOVE_SHARES, the transfer legs).",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INVESTMENT_CHARGE_LINES)
  @ValidateNested({ each: true })
  @Type(() => InvestmentChargeLineDto)
  charges?: InvestmentChargeLineDto[];

  @ApiProperty({
    required: false,
    nullable: true,
    format: "uuid",
    description:
      "One of your own Income categories, for a distribution (DIVIDEND, INTEREST, CAPITAL_GAIN, REINVEST and their refinements). Null clears it. Refused on any other action.",
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsUUID()
  incomeCategoryId?: string | null;

  @ApiProperty({
    required: false,
    description:
      "Accrued interest paid out with a REDEEM, recorded as a linked INTEREST transaction and included in the single cash movement. Refused on any other action.",
    default: 0,
  })
  @IsOptional()
  @IsMoneyAmount(4)
  @Min(0)
  accruedInterest?: number;

  @ApiProperty({
    required: false,
    nullable: true,
    example: -500,
    description:
      "ADJUST_COST_BASIS only: the signed change of the position's total cost basis on the transaction date, in the security's currency. State this or targetCostBasis; stated together, the write is refused unless this change still gives that cost basis. Refused on any other action.",
  })
  @IsOptional()
  @IsMoneyAmount(4)
  basisAdjustment?: number | null;

  @ApiProperty({
    required: false,
    nullable: true,
    example: 10000,
    description:
      "ADJUST_COST_BASIS only: the total cost basis a statement shows on the transaction date, in the security's currency. The change that gives it is worked out and stored as basisAdjustment.",
  })
  @IsOptional()
  @IsMoneyAmount(4)
  @Min(0)
  targetCostBasis?: number | null;

  @ApiProperty({
    required: false,
    description:
      "Exchange rate used to convert the total amount from the security's currency into the cash account's currency. If omitted, the most recent market rate is used. Defaults to 1 when both currencies match.",
  })
  @IsOptional()
  // Strictly positive: zero is not a rate. `@Min(0)` let a request through that
  // previewed as zero cash impact and committed at 1.0 (audit P5-005).
  @IsFxRate()
  exchangeRate?: number;

  @ApiProperty({
    required: false,
    description: "Description of the transaction",
  })
  @IsOptional()
  @IsString()
  @MaxLength(TRANSACTION_NOTE_MAX_LENGTH)
  @SanitizeHtml()
  description?: string;

  @ApiProperty({
    enum: TransactionStatus,
    required: false,
    description:
      "Reconciliation status. Defaults to UNRECONCILED. A VOID transaction moves no shares and no cash.",
  })
  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @ApiProperty({
    required: false,
    nullable: true,
    format: "uuid",
    description:
      "The bond series (bond instrument id) a share-moving transaction of a program-linked security acts on. " +
      "An acquisition without one takes the program's series on sale on the transaction date; " +
      "a removal without one leaves first-in first-out across the account's series. " +
      "Refused for a security that is not linked to a bond program.",
  })
  // One canonical spelling (lower case) before anything compares or stores it.
  @Transform(({ value }) =>
    typeof value === "string" ? value.toLowerCase() : value,
  )
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== undefined)
  @IsUUID()
  bondInstrumentId?: string | null;
}
