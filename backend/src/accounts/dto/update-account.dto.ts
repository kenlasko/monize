import {
  IsString,
  IsOptional,
  IsNumber,
  IsPositive,
  IsBoolean,
  IsEnum,
  MaxLength,
  Min,
  Max,
  IsUUID,
  IsDateString,
  IsIn,
  ValidateIf,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  AccountType,
  INTEREST_BOOKING_MODES,
  InterestBookingMode,
} from "../entities/account.entity";
import { PAYMENT_FREQUENCIES, PaymentFrequency } from "./create-account.dto";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { IsCurrencyCode } from "../../common/validators/is-currency-code.validator";
import {
  MORTGAGE_TYPES,
  MortgageType,
  PREPAYMENT_MODES,
  PrepaymentMode,
} from "../mortgage-type.util";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";

export class UpdateAccountDto {
  @ApiPropertyOptional({
    example: "Updated Account Name",
    description: "Display name for the account",
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  name?: string;

  @ApiPropertyOptional({
    enum: AccountType,
    example: AccountType.CHEQUING,
    description: "Type of account",
  })
  @IsOptional()
  @IsEnum(AccountType)
  accountType?: AccountType;

  @ApiPropertyOptional({
    example: "CAD",
    description: "ISO 4217 currency code (USD, CAD, EUR, etc.)",
    maxLength: 3,
  })
  @IsOptional()
  @IsCurrencyCode()
  currencyCode?: string;

  @ApiPropertyOptional({
    example: 1000.0,
    description: "Opening balance for the account",
  })
  @IsOptional()
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  openingBalance?: number;

  @ApiPropertyOptional({
    example: "Updated account description",
    description: "Optional description of the account",
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @SanitizeHtml()
  description?: string;

  @ApiPropertyOptional({
    example: "****5678",
    description: "Account number (masked or encrypted)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  accountNumber?: string;

  @ApiPropertyOptional({
    example: "BMO Bank of Montreal",
    description: "Legacy free-text financial institution name (deprecated)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  institution?: string;

  @ApiPropertyOptional({
    description:
      "ID of the financial institution this account belongs to. Pass null to clear.",
  })
  @IsOptional()
  @ValidateIf((o) => o.institutionId !== null)
  @IsUUID()
  institutionId?: string | null;

  @ApiPropertyOptional({
    description:
      "Lucide icon name (https://lucide.dev/icons), e.g. piggy-bank; shown instead of the institution's logo. Pass null or an empty string to clear.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsString()
  @MaxLength(50)
  @SanitizeHtml()
  icon?: string | null;

  @ApiPropertyOptional({
    example: 10000.0,
    description: "Credit limit (for credit cards)",
  })
  @IsOptional()
  @IsMoneyAmount(4)
  @IsPositive()
  creditLimit?: number;

  @ApiPropertyOptional({
    example: 4.25,
    description: "Interest rate percentage (for loans, mortgages, savings)",
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  interestRate?: number;

  @ApiPropertyOptional({
    example: 50.0,
    nullable: true,
    description:
      "Notify when the balance drops below this (account currency); null clears it.",
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  lowBalanceThreshold?: number | null;

  @ApiPropertyOptional({
    example: 10000.0,
    nullable: true,
    description:
      "Notify when the balance rises above this (account currency); null clears it.",
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  highBalanceThreshold?: number | null;

  @ApiPropertyOptional({
    example: true,
    description: "Whether this account is a favourite (shown in dashboard)",
  })
  @IsOptional()
  @IsBoolean()
  isFavourite?: boolean;

  @ApiPropertyOptional({
    description: "Sort order for favourite accounts display",
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  favouriteSortOrder?: number;

  @ApiPropertyOptional({
    example: false,
    description: "Whether to exclude this account from net worth calculations",
  })
  @IsOptional()
  @IsBoolean()
  excludeFromNetWorth?: boolean;

  @ApiPropertyOptional({
    example: false,
    description:
      "Whether this is a tax-advantaged account (RRSP, IRA, HSA...): the Tax Summary counts a deductible or credit transfer only into one",
  })
  @IsOptional()
  @IsBoolean()
  isTaxAdvantaged?: boolean;

  // Credit card statement fields
  @ApiPropertyOptional({
    example: 15,
    description: "Day of the month when the credit card payment is due (1-31)",
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(31)
  statementDueDay?: number;

  @ApiPropertyOptional({
    example: 25,
    description:
      "Day of the month that is the last day of the billing cycle (1-31)",
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(31)
  statementSettlementDay?: number;

  // Loan-specific fields
  @ApiPropertyOptional({
    example: 500.0,
    description: "Monthly payment amount for loans",
  })
  @IsOptional()
  @IsMoneyAmount(4)
  @IsPositive()
  paymentAmount?: number;

  @ApiPropertyOptional({
    example: "MONTHLY",
    description:
      "Payment frequency for loans (WEEKLY, BIWEEKLY, MONTHLY, QUARTERLY, YEARLY)",
  })
  @IsOptional()
  @IsString()
  @IsIn(PAYMENT_FREQUENCIES)
  paymentFrequency?: PaymentFrequency;

  @ApiPropertyOptional({
    example: "2024-02-01",
    description: "Start date for loan payments (YYYY-MM-DD)",
  })
  @IsOptional()
  @IsDateString()
  paymentStartDate?: string;

  @ApiPropertyOptional({
    description:
      "Source account ID for loan payments (where payments come from)",
  })
  @IsOptional()
  @IsUUID()
  sourceAccountId?: string;

  @ApiPropertyOptional({
    description: "Category ID for principal portion of payments",
  })
  @IsOptional()
  @IsUUID()
  principalCategoryId?: string;

  @ApiPropertyOptional({
    description:
      "Category ID for the interest portion of payments. Pass null to clear.",
  })
  @IsOptional()
  @ValidateIf((o) => o.interestCategoryId !== null)
  @IsUUID()
  interestCategoryId?: string | null;

  @ApiPropertyOptional({
    description:
      "How interest is recorded, for rate detection: AUTO, SPLIT, or SEPARATE.",
    enum: INTEREST_BOOKING_MODES,
  })
  @IsOptional()
  @IsIn(INTEREST_BOOKING_MODES)
  interestBookingMode?: InterestBookingMode;

  @ApiPropertyOptional({
    description:
      "Category ID used to tag standalone overpayments (extra principal). Pass null to clear.",
  })
  @IsOptional()
  @ValidateIf((o) => o.overpaymentCategoryId !== null)
  @IsUUID()
  overpaymentCategoryId?: string | null;

  @ApiPropertyOptional({
    description:
      "Memo text that marks a payment as a standalone overpayment (case-insensitive substring match). Pass null or empty to clear.",
  })
  @IsOptional()
  @ValidateIf((o) => o.overpaymentMemo !== null)
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  overpaymentMemo?: string | null;

  @ApiPropertyOptional({
    description:
      "Payee ID whose payments count as standalone overpayments (extra principal). Pass null to clear.",
  })
  @IsOptional()
  @ValidateIf((o) => o.overpaymentPayeeId !== null)
  @IsUUID()
  overpaymentPayeeId?: string | null;

  // Foreign-transaction fee
  @ApiPropertyOptional({
    example: 2.5,
    description:
      "Foreign-currency conversion fee as a percentage (0-100), folded into the converted amount on foreign-entered transactions. Pass null to clear.",
  })
  @IsOptional()
  @ValidateIf((o) => o.fxFeePercent !== null)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  fxFeePercent?: number | null;

  // Asset-specific fields
  @ApiPropertyOptional({
    description: "Category ID for tracking value changes on asset accounts",
  })
  @IsOptional()
  @IsUUID()
  assetCategoryId?: string;

  @ApiPropertyOptional({
    example: "2020-06-15",
    description: "Date the asset was acquired (YYYY-MM-DD)",
  })
  @IsOptional()
  @IsDateString()
  dateAcquired?: string;

  @ApiPropertyOptional({
    description:
      "Linked loan/mortgage account ID for the asset equity view (null to unlink)",
  })
  @IsOptional()
  @ValidateIf((o) => o.linkedLoanAccountId !== null)
  @IsUUID()
  linkedLoanAccountId?: string | null;

  // Mortgage-specific fields
  @ApiPropertyOptional({
    example: "CANADIAN_FIXED",
    description:
      "Mortgage type: ANNUITY (nominal rate divided by the payments per year), CANADIAN_FIXED (semi-annual compounding), LINEAR (constant principal) or INTEREST_ONLY (no principal until the final payment). Absent leaves the stored type unchanged.",
    enum: MORTGAGE_TYPES,
  })
  @IsOptional()
  @IsIn(MORTGAGE_TYPES)
  mortgageType?: MortgageType;

  @ApiPropertyOptional({
    example: "SHORTEN_TERM",
    description:
      "LINEAR mortgages only: what an extra repayment does to the constant principal. SHORTEN_TERM (the default when absent) keeps it and ends the loan earlier; LOWER_INSTALLMENT re-derives it as the remaining debt over the remaining payments. Stored as null for every other type.",
    enum: PREPAYMENT_MODES,
  })
  @IsOptional()
  @IsIn(PREPAYMENT_MODES)
  prepaymentMode?: PrepaymentMode | null;

  @ApiPropertyOptional({
    example: 60,
    description: "Mortgage term length in months. 0 means no term.",
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  termMonths?: number;

  @ApiPropertyOptional({
    example: 300,
    description: "Total amortization period in months",
  })
  @IsOptional()
  @IsNumber()
  @IsPositive()
  amortizationMonths?: number;

  @ApiPropertyOptional({
    example: 300000,
    description:
      "Loans and mortgages: the amount originally borrowed, kept apart from the opening balance (the debt where this ledger starts). A LINEAR mortgage's constant principal is this over the scheduled payment count; null falls back to the opening balance. A LINEAR mortgage's scheduled payment is repriced when it changes",
  })
  @IsOptional()
  @IsMoneyAmount(4)
  @IsPositive()
  @Max(999999999999)
  originalPrincipal?: number | null;
}
