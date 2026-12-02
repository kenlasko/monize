import {
  IsString,
  IsNumber,
  IsInt,
  IsUUID,
  IsOptional,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
  Min,
  Max,
  MaxLength,
  IsUrl,
  ValidateIf,
} from "class-validator";
import { Transform, Type } from "class-transformer";
import { CreateScheduledTransactionSplitDto } from "./create-scheduled-transaction-split.dto";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { normalizeWebsite } from "../../common/normalize-website";
import { IsCurrencyCode } from "../../common/validators/is-currency-code.validator";
import { InvestmentAction } from "../../securities/entities/investment-transaction.entity";
import { MAX_REMINDER_DAYS_BEFORE } from "../reminder-window";
import { TRANSACTION_NOTE_MAX_LENGTH } from "../../common/transaction-note";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import { IsFxRate } from "../../common/validators/is-fx-rate.validator";
import { IsShareQuantity } from "../../common/validators/is-share-quantity.validator";
import { IsCustomRecurrence } from "../../common/validators/is-custom-recurrence.validator";
import type { CustomRecurrence } from "../../common/custom-recurrence";
import { InvestmentChargeLineDto } from "../../securities/dto/investment-charge-line.dto";
import { MAX_INVESTMENT_CHARGE_LINES } from "../../securities/investment-charges.util";

export enum FrequencyType {
  ONCE = "ONCE",
  DAILY = "DAILY",
  WEEKLY = "WEEKLY",
  BIWEEKLY = "BIWEEKLY",
  EVERY4WEEKS = "EVERY4WEEKS",
  SEMIMONTHLY = "SEMIMONTHLY",
  MONTHLY = "MONTHLY",
  EVERY2MONTHS = "EVERY2MONTHS",
  QUARTERLY = "QUARTERLY",
  EVERY4MONTHS = "EVERY4MONTHS",
  SEMIANNUAL = "SEMIANNUAL",
  YEARLY = "YEARLY",
  EVERY2YEARS = "EVERY2YEARS",
  /** Repeats by `customRecurrence` (docs/specs/custom-recurrence.md). */
  CUSTOM = "CUSTOM",
}

export class CreateScheduledTransactionDto {
  @IsUUID()
  accountId: string;

  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  name: string;

  @IsOptional()
  @IsUUID()
  payeeId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  payeeName?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  amount: number;

  @IsCurrencyCode()
  currencyCode: string;

  /**
   * Foreign-currency entry. `originalAmount` is the fixed amount the biller
   * charges in `originalCurrencyCode`; `amount` stays the account-currency
   * estimate derived from it at `exchangeRate`. Same contract as
   * CreateTransactionDto -- the two are validated by one shared helper.
   */
  @IsOptional()
  @IsFxRate()
  exchangeRate?: number;

  @IsOptional()
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  originalAmount?: number | null;

  @IsOptional()
  @IsCurrencyCode()
  originalCurrencyCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(TRANSACTION_NOTE_MAX_LENGTH)
  @SanitizeHtml()
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  referenceNumber?: string | null;

  /**
   * Where the bill is paid, linked from the post dialog. Same contract as a
   * payee's website: a bare domain is accepted and stored with https, "" or
   * null clears it, and only http(s) passes, so a `javascript:` address can
   * never become a link that runs it.
   *
   * Normalised before it is validated, so the length bound and the URL check
   * see what will be stored: a schemeless address grows by "https://", and a
   * bound checked on the typed text let it outgrow the column (a 500).
   */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? normalizeWebsite(value) : value,
  )
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsString()
  @MaxLength(2048)
  @IsUrl({
    protocols: ["http", "https"],
    require_protocol: false,
    require_tld: true,
  })
  paymentWebsite?: string | null;

  @IsEnum(FrequencyType)
  frequency: FrequencyType;

  /**
   * The rule a `CUSTOM` schedule repeats by: required with that frequency and
   * refused with any other (docs/specs/custom-recurrence.md section 5). `null`
   * clears it. Validated and canonicalized by `normalizeCustomRecurrence`.
   */
  @IsOptional()
  @IsCustomRecurrence()
  customRecurrence?: CustomRecurrence | null;

  @IsDateString()
  nextDueDate: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  occurrencesRemaining?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  autoPost?: boolean;

  /**
   * Estimate every occurrence's amount from the payee and category's payment
   * history (docs/specs/scheduled-amount-estimate.md). Refused on a split,
   * transfer, investment, foreign-currency or auto-posted schedule, and without
   * a payee and a category to match the history on. `amount` is still sent and
   * still validated; the server replaces it with the next occurrence's estimate
   * when one is known.
   */
  @IsOptional()
  @IsBoolean()
  amountIsEstimated?: boolean;

  /**
   * How many days before an occurrence the reminder email goes out.
   *
   * Bounded, and an integer. Unbounded, a value past `Date`'s range made
   * `addDaysYMD` produce the literal string "NaN-NaN-NaN", which the
   * string-comparing occurrence expander read as an unlimited window: every one
   * of that user's manual bills came back due today, every day, each walked to
   * the 2000-step guard inside a cron shared by every tenant. A year is more
   * than any reminder needs, and `@IsInt` keeps a fractional value out of an
   * INTEGER column.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_REMINDER_DAYS_BEFORE)
  reminderDaysBefore?: number;

  @IsOptional()
  @IsBoolean()
  isTransfer?: boolean;

  @IsOptional()
  @IsUUID()
  transferAccountId?: string;

  @IsOptional()
  @IsBoolean()
  isInvestment?: boolean;

  @IsOptional()
  @IsEnum(InvestmentAction)
  investmentAction?: InvestmentAction;

  @IsOptional()
  @IsUUID()
  investmentSecurityId?: string;

  @IsOptional()
  @IsUUID()
  investmentFundingAccountId?: string;

  @IsOptional()
  @IsShareQuantity()
  @Min(0)
  investmentQuantity?: number;

  @IsOptional()
  @IsMoneyAmount(10)
  @Min(0)
  investmentPrice?: number;

  /**
   * The legacy single figure for the trade's fees and taxes. Sent beside
   * `investmentCharges` it must equal their sum; sent alone and changed it
   * becomes one fee line, resizes the only line, or is refused across several
   * (`docs/specs/investment-charges.md` section 7.2).
   */
  @IsOptional()
  @IsMoneyAmount(4)
  @Min(0)
  investmentCommission?: number;

  /**
   * The trade's template fees and taxes, posted as the occurrence's charge
   * lines. On an update the array replaces the stored lines, in order; omitted,
   * they are left alone; empty, they are removed.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_INVESTMENT_CHARGE_LINES)
  @ValidateNested({ each: true })
  @Type(() => InvestmentChargeLineDto)
  investmentCharges?: InvestmentChargeLineDto[];

  /** One of your own Income categories, for a distribution; null clears it. */
  @IsOptional()
  @ValidateIf((_o, value) => value !== null && value !== "")
  @IsUUID()
  investmentIncomeCategoryId?: string | null;

  @IsOptional()
  @IsMoneyAmount(4)
  investmentTotalAmount?: number;

  @IsOptional()
  @IsFxRate()
  investmentExchangeRate?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateScheduledTransactionSplitDto)
  splits?: CreateScheduledTransactionSplitDto[];

  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  tagIds?: string[];
}
