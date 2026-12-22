import {
  IsString,
  IsOptional,
  IsDateString,
  IsUUID,
  IsBoolean,
  IsEnum,
  MaxLength,
  Min,
  Max,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
  IsNotEmpty,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CreateTransactionSplitDto } from "./create-transaction-split.dto";
import { TransactionStatus } from "../entities/transaction.entity";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { IsCurrencyCode } from "../../common/validators/is-currency-code.validator";
import { TRANSACTION_NOTE_MAX_LENGTH } from "../../common/transaction-note";
import { EXTERNAL_ID_MAX_LENGTH } from "../transaction-external-id";
import { IsFxRate } from "../../common/validators/is-fx-rate.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";

/** The longest free-text payee name a transaction create accepts, matching `transactions.payee_name VARCHAR(255)`. */
export const TRANSACTION_PAYEE_NAME_MAX_LENGTH = 255;

/** The largest magnitude a transaction amount may have. */
export const TRANSACTION_AMOUNT_MAX_MAGNITUDE = 999999999999;

export class CreateTransactionDto {
  @ApiProperty({ description: "Account ID where the transaction occurs" })
  @IsUUID()
  accountId: string;

  @ApiProperty({ description: "Transaction date (YYYY-MM-DD format)" })
  @IsDateString()
  transactionDate: string;

  @ApiPropertyOptional({ description: "Payee ID if using existing payee" })
  @IsOptional()
  @IsUUID()
  payeeId?: string;

  @ApiPropertyOptional({
    description: "Payee name (if not using existing payee)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(TRANSACTION_PAYEE_NAME_MAX_LENGTH)
  @SanitizeHtml()
  payeeName?: string;

  @ApiPropertyOptional({
    description:
      "Category ID for simple transactions (not used for split transactions)",
  })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty({
    description:
      "Transaction amount (positive for income, negative for expense)",
  })
  @IsMoneyAmount()
  @Min(-TRANSACTION_AMOUNT_MAX_MAGNITUDE)
  @Max(TRANSACTION_AMOUNT_MAX_MAGNITUDE)
  amount: number;

  @ApiProperty({ description: "Currency code (e.g., CAD, USD)" })
  @IsCurrencyCode()
  currencyCode: string;

  @ApiPropertyOptional({ description: "Exchange rate (defaults to 1.0)" })
  @IsOptional()
  // Positive and representable at the rate column's ten places (1e-10): a
  // CAD->BTC rate is 0.0000073529.
  @IsFxRate()
  exchangeRate?: number;

  @ApiPropertyOptional({
    description:
      "Original amount as entered in the foreign currency the user actually paid in. Provided together with originalCurrencyCode; amount stays in the account currency.",
  })
  @IsOptional()
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  originalAmount?: number | null;

  @ApiPropertyOptional({
    description:
      "Currency the transaction was actually paid in (foreign entry). Provided together with originalAmount.",
  })
  @IsOptional()
  @IsCurrencyCode()
  originalCurrencyCode?: string | null;

  @ApiPropertyOptional({ description: "Transaction description/notes" })
  @IsOptional()
  @IsString()
  @MaxLength(TRANSACTION_NOTE_MAX_LENGTH)
  @SanitizeHtml()
  description?: string;

  @ApiPropertyOptional({
    description: "Reference number (e.g., cheque number)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  referenceNumber?: string;

  @ApiPropertyOptional({
    description: "Transaction status",
    enum: TransactionStatus,
    default: TransactionStatus.UNRECONCILED,
  })
  @IsOptional()
  @IsEnum(TransactionStatus)
  status?: TransactionStatus;

  @ApiPropertyOptional({
    description: "Reconciliation date (YYYY-MM-DD format)",
  })
  @IsOptional()
  @IsDateString()
  reconciledDate?: string;

  @ApiPropertyOptional({
    description: "Whether this is a split transaction",
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  isSplit?: boolean;

  @ApiPropertyOptional({
    description: "Parent transaction ID for split transactions",
  })
  @IsOptional()
  @IsUUID()
  parentTransactionId?: string;

  @ApiPropertyOptional({
    description:
      "Splits for split transactions. When provided, isSplit is automatically set to true.",
    type: [CreateTransactionSplitDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateTransactionSplitDto)
  splits?: CreateTransactionSplitDto[];

  @ApiPropertyOptional({
    description: "Tag IDs to assign to this transaction",
  })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  tagIds?: string[];

  @ApiPropertyOptional({
    description:
      "Your own stable id for this row (for example the bank's transaction id), unique per account. Send the same key on every retry: a create that repeats a key already used in the account returns the existing transaction instead of creating a second one, so a request whose response was lost can be retried safely. Stored exactly as sent, and not changeable afterwards; find a row by it with GET /transactions?externalId=.",
    maxLength: EXTERNAL_ID_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(EXTERNAL_ID_MAX_LENGTH)
  externalId?: string;

  @ApiPropertyOptional({
    description:
      "A shared expense entry to link the new transaction to, privately. The transaction and the link are saved together: when the entry cannot be linked, nothing is created. Refused in an account someone else owns and with a personal access token, and ignored when externalId names an existing row.",
  })
  @IsOptional()
  @IsUUID()
  sharedEntryId?: string;
}
