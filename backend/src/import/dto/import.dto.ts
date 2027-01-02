import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsString,
  IsUUID,
  IsOptional,
  IsArray,
  ValidateNested,
  MaxLength,
  IsNotEmpty,
  IsIn,
  IsBoolean,
  Matches,
  IsNumber,
  IsInt,
  Min,
  Max,
  ArrayMaxSize,
  IsEnum,
  ValidateIf,
} from "class-validator";
import { Type } from "class-transformer";
import { AccountType } from "../../accounts/entities/account.entity";
import { SanitizeHtml } from "../../common/decorators/sanitize-html.decorator";
import { IsCalendarDate } from "../../common/validators/is-calendar-date.validator";
import { IsMoneyAmount } from "../../common/validators/is-money-amount.validator";
import type { CsvInvestmentSummary } from "../csv-parser";
import {
  DUPLICATE_ACTIONS,
  type DuplicateAction,
  type DuplicateExistingView,
} from "../../import-preview/possible-duplicates";
import { TransactionStatus } from "../../transactions/entities/transaction.entity";
import type {
  ImportJobStatus,
  MnyImportProgress,
} from "../mny/model/mny-import-job";

export class ParseQifDto {
  @ApiProperty({ description: "QIF file content as string" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000_000) // ~10MB limit, matches Express body parser
  content: string;
}

export class CategoryMappingDto {
  @ApiProperty({ description: "Original category name from QIF" })
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  originalName: string;

  @ApiPropertyOptional({ description: "Existing category ID to map to" })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: "Create new category with this name" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  createNew?: string;

  @ApiPropertyOptional({ description: "Parent category ID for new category" })
  @IsOptional()
  @IsUUID()
  parentCategoryId?: string;

  @ApiPropertyOptional({
    description:
      "Name for a new parent category to create (used when parent does not exist yet). " +
      "A colon-delimited path (e.g. Housing:Mortgage) finds or creates every level.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  createNewParentCategoryName?: string;

  @ApiPropertyOptional({
    description: "Whether this category represents a loan payment",
  })
  @IsOptional()
  @IsBoolean()
  isLoanCategory?: boolean;

  @ApiPropertyOptional({
    description: "Existing loan account ID to transfer to",
  })
  @IsOptional()
  @IsUUID()
  loanAccountId?: string;

  @ApiPropertyOptional({ description: "Name for new loan account to create" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  createNewLoan?: string;

  @ApiPropertyOptional({
    description: "Account type for new loan account (LOAN or MORTGAGE)",
  })
  @IsOptional()
  @IsIn(["LOAN", "MORTGAGE"])
  newLoanType?: string;

  @ApiPropertyOptional({
    description: "Initial loan amount for new loan account",
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100_000_000)
  newLoanAmount?: number;

  @ApiPropertyOptional({ description: "Institution name for new loan account" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  newLoanInstitution?: string;
}

export class AccountMappingDto {
  @ApiProperty({ description: "Original transfer account name from QIF" })
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  originalName: string;

  @ApiPropertyOptional({ description: "Existing account ID to map to" })
  @IsOptional()
  @IsUUID()
  accountId?: string;

  @ApiPropertyOptional({ description: "Create new account with this name" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  createNew?: string;

  @ApiPropertyOptional({ description: "Account type for new account" })
  @IsOptional()
  @IsIn([
    "CHEQUING",
    "SAVINGS",
    "CREDIT_CARD",
    "LOAN",
    "MORTGAGE",
    "INVESTMENT",
    "CASH",
    "LINE_OF_CREDIT",
    "ASSET",
    "OTHER",
    "CRYPTO",
  ])
  accountType?: string;

  @ApiPropertyOptional({
    description: "Currency code for new account (e.g., USD, CAD)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currencyCode?: string;
}

export class SecurityMappingDto {
  @ApiProperty({ description: "Original security name/symbol from QIF" })
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  originalName: string;

  @ApiPropertyOptional({ description: "Existing security ID to map to" })
  @IsOptional()
  @IsUUID()
  securityId?: string;

  @ApiPropertyOptional({ description: "Create new security with this symbol" })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @SanitizeHtml()
  createNew?: string;

  @ApiPropertyOptional({ description: "Full name for new security" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  securityName?: string;

  @ApiPropertyOptional({
    description:
      "Security type for new security (STOCK, ETF, MUTUAL_FUND, BOND, GIC, CASH, OTHER)",
  })
  @IsOptional()
  @IsIn([
    "STOCK",
    "ETF",
    "MUTUAL_FUND",
    "BOND",
    "OPTION",
    "EMPLOYEE_OPTION",
    "GIC",
    "CRYPTO",
    "CASH",
    "OTHER",
  ])
  securityType?: string;

  @ApiPropertyOptional({
    description: "Exchange for new security (e.g., TSX, NYSE, NASDAQ)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  exchange?: string;

  @ApiPropertyOptional({
    description: "Currency code for new security (e.g., USD, CAD)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currencyCode?: string;
}

/** The most decisions about possible duplicates one import carries. */
export const MAX_DUPLICATE_DECISIONS = 20_000;

/**
 * What the person decided about one possible duplicate
 * (docs/specs/import-duplicate-review.md section 5): the row's position in the
 * parsed file, the existing transaction it pairs with, and the action.
 */
export class ImportDuplicateDecisionDto {
  @ApiProperty({
    description: "The row's position in the parsed file, 0-based",
  })
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  row: number;

  @ApiProperty({ description: "The existing transaction the row pairs with" })
  @IsUUID()
  transactionId: string;

  @ApiProperty({ enum: DUPLICATE_ACTIONS })
  @IsIn(DUPLICATE_ACTIONS)
  action: DuplicateAction;
}

/** The most lines one confirmed scheduled transaction carries. */
export const MAX_SCHEDULED_POST_LINES = 500;

/** The reviewed amount of one split line of a scheduled transaction. */
export class ImportScheduledPostLineDto {
  @ApiProperty({ description: "The line's id, as the check listed it" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  id: string;

  @ApiProperty({ description: "Signed amount, in the account's currency" })
  @IsMoneyAmount()
  @Min(-999999999999)
  @Max(999999999999)
  amount: number;
}

/**
 * A row of the file the person confirmed is a scheduled bill or deposit
 * (docs/specs/import-scheduled-match.md section 5): the occurrence is posted
 * in the row's place.
 */
export class ImportScheduledPostDto {
  @ApiProperty({
    description: "The row's position in the parsed file, 0-based",
  })
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  row: number;

  @ApiProperty()
  @IsUUID()
  scheduledTransactionId: string;

  @ApiProperty({
    description: "The occurrence's recurrence date, YYYY-MM-DD, as listed",
  })
  @IsCalendarDate()
  occurrenceDate: string;

  @ApiPropertyOptional({
    description: "The override listed on the occurrence, or null",
    nullable: true,
    type: String,
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null && v !== "")
  @IsUUID()
  overrideId?: string | null;

  @ApiPropertyOptional({
    description:
      "Every split line with its reviewed amount; they add up to the row's amount. Only for a split.",
    type: [ImportScheduledPostLineDto],
    maxItems: MAX_SCHEDULED_POST_LINES,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SCHEDULED_POST_LINES)
  @ValidateNested({ each: true })
  @Type(() => ImportScheduledPostLineDto)
  lines?: ImportScheduledPostLineDto[];
}

/** The decisions field every single-account file import shares. */
class DuplicateDecisionsField {
  @ApiPropertyOptional({
    description:
      "Decisions about the possible duplicates the check listed. A pair without one is kept: the row is skipped as possibleDuplicate.",
    type: [ImportDuplicateDecisionDto],
    maxItems: MAX_DUPLICATE_DECISIONS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_DUPLICATE_DECISIONS)
  @ValidateNested({ each: true })
  @Type(() => ImportDuplicateDecisionDto)
  duplicateDecisions?: ImportDuplicateDecisionDto[];

  @ApiPropertyOptional({
    description:
      "The rows confirmed as scheduled transactions, from the check's scheduledMatches. A row not named here is imported as usual.",
    type: [ImportScheduledPostDto],
    maxItems: MAX_DUPLICATE_DECISIONS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_DUPLICATE_DECISIONS)
  @ValidateNested({ each: true })
  @Type(() => ImportScheduledPostDto)
  scheduledPosts?: ImportScheduledPostDto[];
}

export class ImportQifDto extends DuplicateDecisionsField {
  @ApiProperty({ description: "QIF file content as string" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000_000) // ~10MB limit, matches Express body parser
  content: string;

  @ApiProperty({ description: "Account ID to import transactions into" })
  @IsUUID()
  accountId: string;

  @ApiProperty({ description: "Category mappings", type: [CategoryMappingDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CategoryMappingDto)
  categoryMappings: CategoryMappingDto[];

  @ApiProperty({
    description: "Account mappings for transfers",
    type: [AccountMappingDto],
  })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AccountMappingDto)
  accountMappings: AccountMappingDto[];

  @ApiPropertyOptional({
    description: "Security mappings for investment transactions",
    type: [SecurityMappingDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SecurityMappingDto)
  securityMappings?: SecurityMappingDto[];

  @ApiPropertyOptional({
    description:
      "Date format to use for parsing (MM/DD/YYYY, DD/MM/YYYY, YYYY-MM-DD, YYYY-DD-MM)",
  })
  @IsOptional()
  @IsString()
  @Matches(/^[YDMW/\-.]+$/, {
    message:
      "dateFormat must contain only date pattern characters (Y, M, D) and separators (/, -, .)",
  })
  @MaxLength(20)
  dateFormat?: string;
}

export class CsvUnreadableDateRowDto {
  @ApiProperty({
    description:
      "The line of the file the row starts on, 1-based with the header",
  })
  rowNumber: number;

  @ApiProperty({
    description: "The date field as the file gave it, empty when it has none",
  })
  rawDate: string;
}

export class CsvUnreadableDatesDto {
  @ApiProperty({ description: "How many rows have a date that cannot be read" })
  count: number;

  @ApiProperty({
    type: [CsvUnreadableDateRowDto],
    description: "The first of them in file order (at most SKIPPED_ROWS_LIMIT)",
  })
  rows: CsvUnreadableDateRowDto[];
}

export class CsvUnreadableAmountRowDto {
  @ApiProperty({
    description:
      "The line of the file the row starts on, 1-based with the header",
  })
  rowNumber: number;

  @ApiProperty({
    description: "The cell named by `field`, as the file gave it",
  })
  rawAmount: string;

  @ApiPropertyOptional({
    enum: ["amount", "quantity", "price", "commission", "tax"],
    description: "The CSV column the text is in; absent for QIF and OFX",
  })
  field?: "amount" | "quantity" | "price" | "commission" | "tax";
}

export class CsvUnreadableAmountsDto {
  @ApiProperty({
    description: "How many rows have an amount that cannot be read",
  })
  count: number;

  @ApiProperty({
    type: [CsvUnreadableAmountRowDto],
    description: "The first of them in file order (at most SKIPPED_ROWS_LIMIT)",
  })
  rows: CsvUnreadableAmountRowDto[];
}

export class ParsedQifResponseDto {
  @ApiProperty()
  accountType: string;

  @ApiPropertyOptional({
    description: "Account name from QIF file, if present",
  })
  accountName: string;

  @ApiProperty()
  transactionCount: number;

  @ApiProperty({ type: [String] })
  categories: string[];

  @ApiProperty({ type: [String] })
  transferAccounts: string[];

  @ApiProperty({
    type: [String],
    description: "Unique securities found in investment transactions",
  })
  securities: string[];

  @ApiProperty()
  dateRange: {
    start: string;
    end: string;
  };

  @ApiProperty({ description: "Detected date format" })
  detectedDateFormat: string;

  @ApiPropertyOptional({
    description:
      "QIF only: true when the file's dates prove the detected format (a part above 12 or an ISO shape), false when it is the month-first default",
  })
  dateFormatConclusive?: boolean;

  @ApiProperty({ type: [String], description: "Sample dates from the file" })
  sampleDates: string[];

  @ApiPropertyOptional({
    description: "Opening balance from QIF file, if present",
  })
  openingBalance: number | null;

  @ApiPropertyOptional({ description: "Date of the opening balance record" })
  openingBalanceDate: string | null;

  @ApiPropertyOptional({
    description:
      "Investment-mode CSV parse summary: per-action counts, cash fallbacks, and rejected rows",
  })
  investmentSummary?: CsvInvestmentSummary;

  @ApiPropertyOptional({
    type: () => CsvUnreadableDatesDto,
    description:
      "The rows (CSV; `rowNumber` is the line), QIF records (the line the record starts on) and OFX transactions (their 1-based position) the import will leave out because their date cannot be read",
  })
  unreadableDates?: CsvUnreadableDatesDto;

  @ApiPropertyOptional({
    type: () => CsvUnreadableAmountsDto,
    description:
      "The rows (CSV), records (QIF) or transactions (OFX) the import will leave out because their amount cannot be read; `rowNumber` is the line of a CSV row or QIF record, the position of an OFX transaction",
  })
  unreadableAmounts?: CsvUnreadableAmountsDto;
}

/**
 * Why an import left a row of the file out: `alreadyImported` when the account
 * already holds the row's bank id (OFX `FITID`), `duplicateTransfer` when the
 * transfer is already recorded between the same two accounts,
 * `unreadableDate` when a CSV row's date cannot be read under the mapping's
 * date format (or the row has none), `unreadableAmount` when a CSV row's amount
 * (or debit or credit) field, a QIF record's amount, price, commission or
 * quantity, or an OFX transaction's amount holds text that cannot be read,
 * `unreadableAmountTransfer` when that record is a transfer, whose other leg
 * may already have been created from the other account's record,
 * `unreadableDateTransfer` the same for a QIF or OFX transfer whose date cannot
 * be read. The
 * rest are an investment-mode CSV row
 * whose action needs data it does not carry (`InvestmentRejectReason`):
 * `missingSecurity`, `missingQuantity`, `missingAmount`, `missingProceeds`
 * (a sell with neither price nor amount), `missingSplitRatio`.
 */
export const IMPORT_SKIP_REASONS = [
  "alreadyImported",
  "duplicateTransfer",
  // A possible duplicate (docs/specs/import-duplicate-review.md section 5):
  // the person chose to keep the existing transaction, or did not decide.
  "keptExisting",
  "possibleDuplicate",
  "unreadableDate",
  "unreadableAmount",
  "unreadableAmountTransfer",
  "unreadableDateTransfer",
  "missingSecurity",
  "missingQuantity",
  "missingAmount",
  "missingProceeds",
  "missingSplitRatio",
] as const;

export type ImportSkipReason = (typeof IMPORT_SKIP_REASONS)[number];

export class ImportSkippedRowDto {
  @ApiProperty({
    description:
      "The row's date, YYYY-MM-DD; empty when the reason is `unreadableDate`, whose `rawDate` carries the file's text",
  })
  date: string;

  @ApiProperty({ description: "The row's amount as the file gave it" })
  amount: number;

  @ApiProperty({
    description: "The currency of the account the row was imported into",
  })
  currencyCode: string;

  @ApiProperty({ description: "The row's payee text, empty when it has none" })
  payee: string;

  @ApiProperty({ enum: IMPORT_SKIP_REASONS })
  reason: ImportSkipReason;

  @ApiPropertyOptional({
    description:
      "The line of the file the row starts on, 1-based with the header; set for a CSV row the parse left out (`unreadableDate`, `unreadableAmount` and the investment-mode reasons); for a QIF record the line it starts on, for an OFX transaction its 1-based position (`unreadableAmount`, `unreadableDate`)",
  })
  rowNumber?: number;

  @ApiPropertyOptional({
    description:
      "The date field as the file gave it, empty when it has none; set for `unreadableDate`",
  })
  rawDate?: string;

  @ApiPropertyOptional({
    description:
      "The cell named by `field` (the amount when `field` is absent), as the file gave it; set for `unreadableAmount`, and for an `unreadableDate` whose amount cannot be read either; `amount` is 0 because the file's text gives none",
  })
  rawAmount?: string;

  @ApiPropertyOptional({
    enum: ["amount", "quantity", "price", "commission", "tax"],
    description:
      "The CSV column `rawAmount` is in; set for a CSV `unreadableAmount` row",
  })
  field?: "amount" | "quantity" | "price" | "commission" | "tax";
}

/**
 * How many skipped rows the result names. `skipped` keeps the full count; the
 * import screen shows at most this many and counts the rest.
 */
export const SKIPPED_ROWS_LIMIT = 50;

export class ImportResultDto {
  @ApiProperty()
  imported: number;

  @ApiProperty()
  skipped: number;

  @ApiProperty({
    type: [ImportSkippedRowDto],
    description: `The first ${SKIPPED_ROWS_LIMIT} rows counted in \`skipped\`, in the order the import reached them, so a person can see which rows of the file were not written and why. \`skipped\` keeps the full count.`,
  })
  skippedRows: ImportSkippedRowDto[];

  @ApiProperty()
  errors: number;

  @ApiProperty({ type: [String] })
  errorMessages: string[];

  @ApiProperty()
  categoriesCreated: number;

  @ApiProperty()
  accountsCreated: number;

  @ApiProperty()
  payeesCreated: number;

  @ApiProperty()
  securitiesCreated: number;

  @ApiPropertyOptional({
    description:
      "Maps of created entity original names to their new IDs (for bulk import coordination)",
  })
  createdMappings?: {
    categories: Record<string, string>;
    accounts: Record<string, string>;
    loans: Record<string, string>;
    securities: Record<string, string>;
  };

  @ApiPropertyOptional({
    description:
      "IDs of loan/mortgage accounts that were created or received transactions during import and do not yet have scheduled payments configured",
  })
  loanAccountsNeedingSetup?: Array<{
    accountId: string;
    accountName: string;
    accountType: string;
    currencyCode: string;
  }>;

  @ApiPropertyOptional({
    description:
      "Number of imported share acquisitions of a bond-program security stored without a series (the file names none and none was on sale on the date, or the action has no purchase date): the bond lots report such a row until its series is chosen. Absent when zero.",
  })
  bondRowsWithoutSeries?: number;

  @ApiPropertyOptional({
    description:
      "Number of Quicken merged split transfers that were automatically removed during import",
  })
  mergedTransfersDeleted?: number;

  @ApiPropertyOptional({
    description:
      "Rows and split lines imported uncategorized because the category the file named maps to a Transfer category, which goes only on a transfer. Absent when zero.",
  })
  categoriesNotFitting?: number;

  @ApiPropertyOptional({
    description:
      "Dividend, interest, capital-gain and reinvestment rows imported without an income category because the category the file named maps to one that is not an Income category. Absent when zero.",
  })
  incomeCategoriesNotFitting?: number;

  @ApiPropertyOptional({
    description:
      "Categories whose QIF tax schedule (`R`) names a TXF refnum neither the US nor the Canadian catalogue has, so the import gave them a neutral line on a form of its own rather than guess a meaning. Absent when zero.",
  })
  neutralTaxLines?: number;

  @ApiPropertyOptional({
    description:
      "Employee stock option events (Grant, Vest, Exercise, Expire) imported as a record that moves no cash and no shares although the file stated an amount for them. Absent when zero.",
  })
  optionEventsWithAmount?: number;

  @ApiPropertyOptional({
    description:
      "Possible duplicates merged into the existing transaction they pair with. Absent when zero.",
  })
  duplicatesMerged?: number;

  @ApiPropertyOptional({
    description:
      "Possible duplicates imported after the existing transaction they pair with was deleted (also counted in `imported`). Absent when zero.",
  })
  duplicatesReplaced?: number;

  @ApiPropertyOptional({
    description:
      "Rows whose scheduled transaction was posted in their place (not counted in `imported`). Absent when zero.",
  })
  scheduledPosted?: number;

  @ApiPropertyOptional({
    description:
      "Number of imported transactions that one of the user's transaction rules (trigger: import) changed. Absent when no rule changed a row.",
  })
  transactionsChangedByRules?: number;

  @ApiPropertyOptional({
    type: [String],
    description:
      "Warnings about suspect transactions that may need manual review (e.g. potential Quicken merged transfers that could not be reliably auto-removed)",
  })
  warnings?: string[];
}

/** The existing transaction a file row pairs with, as the check shows it. */
export class ImportDuplicateExistingDto implements DuplicateExistingView {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: "YYYY-MM-DD" })
  transactionDate: string;

  @ApiProperty({ description: "Signed amount as a decimal string" })
  amount: string;

  @ApiProperty({ nullable: true, type: String })
  payeeName: string | null;

  @ApiProperty({ nullable: true, type: String })
  categoryName: string | null;

  @ApiProperty({ nullable: true, type: String })
  description: string | null;

  @ApiProperty({ nullable: true, type: String })
  referenceNumber: string | null;

  @ApiProperty({ enum: TransactionStatus })
  status: TransactionStatus;

  @ApiProperty()
  isTransfer: boolean;

  @ApiProperty()
  isSplit: boolean;

  @ApiProperty({ nullable: true, type: String })
  transferAccountName: string | null;
}

/** One possible duplicate of a file import. */
export class ImportDuplicateRowDto {
  @ApiProperty({
    description: "The row's position in the parsed file, 0-based",
  })
  row: number;

  @ApiProperty({ description: "YYYY-MM-DD" })
  transactionDate: string;

  @ApiProperty()
  amount: number;

  @ApiProperty({ nullable: true, type: String })
  payee: string | null;

  @ApiProperty({ nullable: true, type: String })
  memo: string | null;

  @ApiProperty({ nullable: true, type: String })
  referenceNumber: string | null;

  @ApiProperty({ type: ImportDuplicateExistingDto })
  existingTransaction: ImportDuplicateExistingDto;

  @ApiProperty({ enum: DUPLICATE_ACTIONS, isArray: true })
  duplicateActions: DuplicateAction[];
}

/** A row of the file, beside the scheduled transaction it looks like. */
class ImportScheduledRowDto {
  @ApiProperty({
    description: "The row's position in the parsed file, 0-based",
  })
  row: number;

  @ApiProperty({ description: "YYYY-MM-DD" })
  transactionDate: string;

  @ApiProperty()
  amount: number;

  @ApiProperty({ nullable: true, type: String })
  payee: string | null;

  @ApiProperty({ nullable: true, type: String })
  memo: string | null;

  @ApiProperty({ nullable: true, type: String })
  referenceNumber: string | null;
}

/** One line of a split scheduled transaction, at what posting it would book. */
export class ImportScheduledLineDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ nullable: true, type: String })
  categoryName: string | null;

  @ApiProperty({ nullable: true, type: String })
  transferAccountName: string | null;

  @ApiProperty({ nullable: true, type: String })
  memo: string | null;

  @ApiProperty()
  amount: number;
}

/** The scheduled occurrence a row looks like. */
export class ImportScheduledOccurrenceDto {
  @ApiProperty()
  scheduledTransactionId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ description: "The recurrence date that names it, YYYY-MM-DD" })
  occurrenceDate: string;

  @ApiProperty({ nullable: true, type: String })
  overrideId: string | null;

  @ApiProperty({ description: "The date it falls on, YYYY-MM-DD" })
  dueDate: string;

  @ApiProperty()
  amount: number;

  @ApiProperty({ description: "The amount is an estimate from past payments" })
  estimated: boolean;

  @ApiProperty({ nullable: true, type: String })
  payeeName: string | null;

  @ApiProperty({ nullable: true, type: String })
  categoryName: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The account a scheduled transfer pays into",
  })
  transferAccountName: string | null;

  @ApiProperty({
    type: [String],
    description:
      "Every account posting it writes a transaction in, besides the file's",
  })
  transferAccountIds: string[];

  @ApiProperty({
    type: [ImportScheduledLineDto],
    description: "The split's lines; empty when it is not split",
  })
  lines: ImportScheduledLineDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The line a difference in amount goes on unless changed",
  })
  differenceLineId: string | null;
}

/** A row that looks like a scheduled transaction still due. */
export class ImportScheduledMatchDto extends ImportScheduledRowDto {
  @ApiProperty({ description: "Payee, date and amount all agree" })
  exact: boolean;

  @ApiProperty({ type: ImportScheduledOccurrenceDto })
  scheduled: ImportScheduledOccurrenceDto;
}

/** A row whose scheduled transaction has an earlier occurrence still open. */
export class ImportScheduledBlockedDto extends ImportScheduledRowDto {
  @ApiProperty()
  scheduledTransactionId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ description: "The occurrence the row looks like, YYYY-MM-DD" })
  dueDate: string;

  @ApiProperty({
    description: "The earlier occurrence to post or skip first, YYYY-MM-DD",
  })
  blockedByDueDate: string;
}

/** `POST /import/{qif,ofx,csv}/duplicates`: nothing in it was written. */
export class ImportDuplicatesResponseDto {
  @ApiProperty()
  accountId: string;

  @ApiProperty()
  currencyCode: string;

  @ApiProperty({ type: [ImportDuplicateRowDto] })
  rows: ImportDuplicateRowDto[];

  @ApiProperty({
    type: [ImportScheduledMatchDto],
    description: "The rows that look like a scheduled transaction still due",
  })
  scheduledMatches: ImportScheduledMatchDto[];

  @ApiProperty({
    type: [ImportScheduledBlockedDto],
    description:
      "The rows whose scheduled transaction has an earlier occurrence to post or skip first",
  })
  scheduledBlocked: ImportScheduledBlockedDto[];
}

// --- Multi-account QIF DTOs ---

export class QifAccountTypeChoiceDto {
  @ApiProperty({
    description:
      "Account name exactly as the file spells it, for an account whose type the file leaves unknown",
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  accountName: string;

  @ApiProperty({ enum: AccountType, description: "Type to create it as" })
  @IsEnum(AccountType)
  accountType: AccountType;
}

export class ImportQifMultiAccountDto {
  @ApiProperty({ description: "QIF file content as string" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000_000)
  content: string;

  @ApiProperty({
    description: "Currency code for new accounts (e.g., USD, CAD)",
  })
  @IsString()
  @MaxLength(3)
  currencyCode: string;

  @ApiPropertyOptional({
    description:
      "Date format to use for parsing (MM/DD/YYYY, DD/MM/YYYY, YYYY-MM-DD, YYYY-DD-MM)",
  })
  @IsOptional()
  @IsString()
  @Matches(/^[YDMW/\-.]+$/, {
    message:
      "dateFormat must contain only date pattern characters (Y, M, D) and separators (/, -, .)",
  })
  @MaxLength(20)
  dateFormat?: string;

  @ApiPropertyOptional({
    description: "Security mappings for investment transactions",
    type: [SecurityMappingDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SecurityMappingDto)
  securityMappings?: SecurityMappingDto[];

  @ApiPropertyOptional({
    description:
      "The user's type for each account the file leaves without one; a type the file names is kept",
    type: [QifAccountTypeChoiceDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => QifAccountTypeChoiceDto)
  accountTypes?: QifAccountTypeChoiceDto[];

  @ApiPropertyOptional({
    description:
      "Import the file although its exact contents were already imported. Without it such a start is refused with a 409 and errorCode `qifAlreadyImported`; with it the transactions are added a second time.",
  })
  @IsOptional()
  @IsBoolean()
  importAgain?: boolean;
}

/** A full-file QIF import as the wizard, or a script, polls it. */
export class QifImportJobDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: ["pending", "running", "completed", "failed"] })
  status: ImportJobStatus;

  @ApiPropertyOptional({
    description:
      "Phase while running (preparing, reference, transactions, finalizing), with the transactions done and their total in the transactions phase",
  })
  progress: MnyImportProgress | null;

  @ApiPropertyOptional({
    type: ImportResultDto,
    description: "What the import created, once the job has completed",
  })
  result: ImportResultDto | null;

  @ApiPropertyOptional({
    description:
      "Why a failed job failed, as a stable code. `qifImportRefused` comes with the reason in errorMessage.",
  })
  errorKey: string | null;

  @ApiPropertyOptional({
    description: "The reason the import was refused, when errorKey names one",
  })
  errorMessage: string | null;

  @ApiProperty({
    description:
      "True once the import's rows are saved. A job that failed after that must not be started again: the file is already imported.",
  })
  dataCommitted: boolean;

  @ApiPropertyOptional()
  startedAt: Date | null;

  @ApiPropertyOptional()
  completedAt: Date | null;
}

export class ParsedQifMultiAccountResponseDto {
  @ApiProperty({ description: "Whether this is a multi-account QIF file" })
  isMultiAccount: boolean;

  @ApiProperty({
    description: "Category definitions from !Type:Cat sections",
  })
  categoryDefs: Array<{
    name: string;
    description: string;
    isIncome: boolean;
  }>;

  @ApiProperty({
    description: "Tag definitions from !Type:Tag sections",
  })
  tagDefs: Array<{
    name: string;
    description: string;
  }>;

  @ApiProperty({
    description:
      "Account blocks found in the file; accountType is null when the file names no type QIF defines",
  })
  accounts: Array<{
    accountName: string;
    accountType: string | null;
    transactionCount: number;
    dateRange: { start: string; end: string };
  }>;

  @ApiProperty()
  totalTransactionCount: number;

  @ApiProperty({
    type: [String],
    description: "Unique securities found across investment account blocks",
  })
  securities: string[];

  @ApiProperty({ description: "Detected date format" })
  detectedDateFormat: string;

  @ApiProperty({ type: [String], description: "Sample dates from the file" })
  sampleDates: string[];

  @ApiPropertyOptional({
    type: () => CsvUnreadableAmountsDto,
    description:
      "The QIF records, across all accounts, the import will leave out because an amount cannot be read; `rowNumber` is the line the record starts on",
  })
  unreadableAmounts?: CsvUnreadableAmountsDto;

  @ApiPropertyOptional({
    type: () => CsvUnreadableDatesDto,
    description:
      "The QIF records, across all accounts, the import will leave out because a date cannot be read; `rowNumber` is the line the record starts on",
  })
  unreadableDates?: CsvUnreadableDatesDto;
}

// --- OFX DTOs ---

export class ParseOfxDto {
  @ApiProperty({ description: "OFX file content as string" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000_000)
  content: string;
}

export class ImportOfxDto extends DuplicateDecisionsField {
  @ApiProperty({ description: "OFX file content as string" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000_000)
  content: string;

  @ApiProperty({ description: "Account ID to import transactions into" })
  @IsUUID()
  accountId: string;

  @ApiProperty({ description: "Category mappings", type: [CategoryMappingDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CategoryMappingDto)
  categoryMappings: CategoryMappingDto[];

  @ApiProperty({
    description: "Account mappings for transfers",
    type: [AccountMappingDto],
  })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AccountMappingDto)
  accountMappings: AccountMappingDto[];

  @ApiPropertyOptional({
    description: "Date format override",
  })
  @IsOptional()
  @IsString()
  @Matches(/^[YDMW/\-.]+$/, {
    message:
      "dateFormat must contain only date pattern characters (Y, M, D) and separators (/, -, .)",
  })
  @MaxLength(20)
  dateFormat?: string;

  @ApiPropertyOptional({
    description:
      "Which statement of the file to import, as its 0-based position (statementIndex in the parse answer). Required for a file of several statements",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  statementIndex?: number;

  @ApiPropertyOptional({
    description:
      "Import a statement whose currency is not the account's: the file's currency code is wrong, and its amounts are in the account's currency",
  })
  @IsOptional()
  @IsBoolean()
  confirmCurrencyMismatch?: boolean;

  @ApiPropertyOptional({
    description:
      "Import into an account that another bank account's statements already go to",
  })
  @IsOptional()
  @IsBoolean()
  confirmSharedAccount?: boolean;

  @ApiPropertyOptional({
    description:
      "Remember that this bank account's statements go to accountId, once the import succeeds",
  })
  @IsOptional()
  @IsBoolean()
  rememberAccount?: boolean;
}

// --- CSV DTOs ---

export class CsvActionKeywordsDto {
  @ApiPropertyOptional({ description: "Values classified as buys" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  buy?: string[];

  @ApiPropertyOptional({ description: "Values classified as sells" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  sell?: string[];

  @ApiPropertyOptional({ description: "Values classified as dividends" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  dividend?: string[];

  @ApiPropertyOptional({ description: "Values classified as interest" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  interest?: string[];

  @ApiPropertyOptional({
    description: "Values classified as capital gain distributions",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  capitalGain?: string[];

  @ApiPropertyOptional({ description: "Values classified as reinvestments" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  reinvest?: string[];

  @ApiPropertyOptional({ description: "Values classified as stock splits" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  split?: string[];

  @ApiPropertyOptional({
    description: "Values classified as share transfers in",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  transferIn?: string[];

  @ApiPropertyOptional({
    description: "Values classified as share transfers out",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  transferOut?: string[];

  @ApiPropertyOptional({
    description: "Values classified as share additions (no cost)",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  addShares?: string[];

  @ApiPropertyOptional({ description: "Values classified as share removals" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  removeShares?: string[];

  @ApiPropertyOptional({ description: "Values classified as cash deposits" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  cashIn?: string[];

  @ApiPropertyOptional({
    description: "Values classified as cash withdrawals/fees",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  cashOut?: string[];
}

export class CsvColumnMappingConfigDto {
  @ApiProperty({ description: "Column index for date field" })
  @IsInt()
  @Min(0)
  @Max(100)
  date: number;

  @ApiPropertyOptional({ description: "Column index for single amount field" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  amount?: number;

  @ApiPropertyOptional({
    description: "Column index for debit amount (used with credit)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  debit?: number;

  @ApiPropertyOptional({
    description: "Column index for credit amount (used with debit)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  credit?: number;

  @ApiPropertyOptional({ description: "Column index for payee field" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  payee?: number;

  @ApiPropertyOptional({ description: "Column index for category field" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  category?: number;

  @ApiPropertyOptional({ description: "Column index for subcategory field" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  subcategory?: number;

  @ApiPropertyOptional({ description: "Column index for memo field" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  memo?: number;

  @ApiPropertyOptional({
    description: "Column index for reference number field",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  referenceNumber?: number;

  @ApiPropertyOptional({
    description:
      "Column index for tags field (multi-tag values auto-split on the detected separator: |, ;, or ,)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  tags?: number;

  @ApiPropertyOptional({
    description:
      "Column index for reconciliation status field (values are mapped to Monize statuses via keyword matching)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  reconciliationStatus?: number;

  @ApiProperty({
    description:
      "Date format for parsing: a built-in one (MM/DD/YYYY, DD/MM/YYYY, YYYY-MM-DD, YYYY-DD-MM, DD-MMM-YYYY, MMM DD, YYYY) or a pattern of YYYY, YY, MMM, MM, DD and separators",
  })
  @IsString()
  // Space and comma separate a month name ("MMM DD, YYYY", "DD MMM YYYY").
  @Matches(/^[YDMW/\-., ]+$/, {
    message:
      "dateFormat must contain only date pattern characters (Y, M, D) and separators (/, -, ., comma, space)",
  })
  @MaxLength(20)
  dateFormat: string;

  @ApiPropertyOptional({
    description:
      "Reverse the sign of single-amount values (for credit card CSVs where debits are positive)",
  })
  @IsOptional()
  @IsBoolean()
  reverseSign?: boolean;

  @ApiPropertyOptional({
    description:
      "Column index for transaction type indicator (income/expense/transfer)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  amountTypeColumn?: number;

  @ApiPropertyOptional({
    description:
      "Values indicating income (force amount positive), case-insensitive match",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  incomeValues?: string[];

  @ApiPropertyOptional({
    description:
      "Values indicating expense (negate amount), case-insensitive match",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  expenseValues?: string[];

  @ApiPropertyOptional({
    description:
      "Values indicating transfer out (negate + mark as transfer), case-insensitive match",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  transferOutValues?: string[];

  @ApiPropertyOptional({
    description:
      "Values indicating transfer in (positive + mark as transfer), case-insensitive match",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @ArrayMaxSize(20)
  transferInValues?: string[];

  @ApiPropertyOptional({
    description:
      "Column index for transfer account name (defaults to category column if not set)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  transferAccountColumn?: number;

  @ApiProperty({ description: "Whether the CSV has a header row" })
  @IsBoolean()
  hasHeader: boolean;

  @ApiProperty({ description: "CSV delimiter character" })
  @IsString()
  @MaxLength(1)
  delimiter: string;

  @ApiPropertyOptional({
    description:
      "Treat rows as investment transactions classified by the action column",
  })
  @IsOptional()
  @IsBoolean()
  investmentMode?: boolean;

  @ApiPropertyOptional({
    description:
      "Column index for investment action (required in investment mode)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  actionColumn?: number;

  @ApiPropertyOptional({
    description:
      "Column index for security symbol or name (required in investment mode)",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  securityColumn?: number;

  @ApiPropertyOptional({ description: "Column index for share quantity" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  quantityColumn?: number;

  @ApiPropertyOptional({ description: "Column index for per-share price" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  priceColumn?: number;

  @ApiPropertyOptional({ description: "Column index for commission/fees" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  commissionColumn?: number;

  @ApiPropertyOptional({
    description:
      "Column index for taxes on the row (withholding, transaction tax); one TAX charge line",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  taxColumn?: number;

  @ApiPropertyOptional({
    description:
      "Per-action keyword overrides for classifying action-column values (a list replaces the built-in defaults for that action)",
    type: CsvActionKeywordsDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CsvActionKeywordsDto)
  actionKeywords?: CsvActionKeywordsDto;
}

export class CsvTransferRuleDto {
  @ApiProperty({ description: "Match type: payee or category" })
  @IsIn(["payee", "category"])
  type: "payee" | "category";

  @ApiProperty({ description: "Pattern to match (case-insensitive contains)" })
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  pattern: string;

  @ApiProperty({ description: "Transfer account name" })
  @IsString()
  @MaxLength(255)
  @SanitizeHtml()
  accountName: string;
}

export class ParseCsvHeadersDto {
  @ApiProperty({ description: "CSV file content as string" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000_000)
  content: string;

  @ApiPropertyOptional({
    description: "CSV delimiter (auto-detected if omitted)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(1)
  delimiter?: string;
}

export class ParseCsvDto {
  @ApiProperty({ description: "CSV file content as string" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000_000)
  content: string;

  @ApiProperty({
    description: "Column mapping configuration",
    type: CsvColumnMappingConfigDto,
  })
  @ValidateNested()
  @Type(() => CsvColumnMappingConfigDto)
  columnMapping: CsvColumnMappingConfigDto;

  @ApiPropertyOptional({
    description: "Transfer detection rules",
    type: [CsvTransferRuleDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CsvTransferRuleDto)
  transferRules?: CsvTransferRuleDto[];
}

export class ImportCsvDto extends DuplicateDecisionsField {
  @ApiProperty({ description: "CSV file content as string" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10_000_000)
  content: string;

  @ApiProperty({ description: "Account ID to import transactions into" })
  @IsUUID()
  accountId: string;

  @ApiProperty({
    description: "Column mapping configuration",
    type: CsvColumnMappingConfigDto,
  })
  @ValidateNested()
  @Type(() => CsvColumnMappingConfigDto)
  columnMapping: CsvColumnMappingConfigDto;

  @ApiPropertyOptional({
    description: "Transfer detection rules",
    type: [CsvTransferRuleDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CsvTransferRuleDto)
  transferRules?: CsvTransferRuleDto[];

  @ApiProperty({ description: "Category mappings", type: [CategoryMappingDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CategoryMappingDto)
  categoryMappings: CategoryMappingDto[];

  @ApiProperty({
    description: "Account mappings for transfers",
    type: [AccountMappingDto],
  })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AccountMappingDto)
  accountMappings: AccountMappingDto[];

  @ApiPropertyOptional({
    description: "Security mappings for investment-mode imports",
    type: [SecurityMappingDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SecurityMappingDto)
  securityMappings?: SecurityMappingDto[];

  @ApiPropertyOptional({
    description:
      "Date format override; the wizard sends the column mapping's, so it takes the same patterns",
  })
  @IsOptional()
  @IsString()
  // Space and comma separate a month name ("MMM DD, YYYY"), as in
  // CsvColumnMappingConfigDto.dateFormat.
  @Matches(/^[YDMW/\-., ]+$/, {
    message:
      "dateFormat must contain only date pattern characters (Y, M, D) and separators (/, -, ., comma, space)",
  })
  @MaxLength(20)
  dateFormat?: string;
}

// --- CSV Column Mapping CRUD DTOs ---

export class CreateColumnMappingDto {
  @ApiProperty({ description: "User-defined name for this mapping" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @SanitizeHtml()
  name: string;

  @ApiProperty({
    description: "Column mapping configuration",
    type: CsvColumnMappingConfigDto,
  })
  @ValidateNested()
  @Type(() => CsvColumnMappingConfigDto)
  columnMappings: CsvColumnMappingConfigDto;

  @ApiPropertyOptional({
    description: "Transfer detection rules",
    type: [CsvTransferRuleDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CsvTransferRuleDto)
  transferRules?: CsvTransferRuleDto[];
}

export class UpdateColumnMappingDto {
  @ApiPropertyOptional({ description: "Updated name" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @SanitizeHtml()
  name?: string;

  @ApiPropertyOptional({
    description: "Updated column mapping configuration",
    type: CsvColumnMappingConfigDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CsvColumnMappingConfigDto)
  columnMappings?: CsvColumnMappingConfigDto;

  @ApiPropertyOptional({
    description: "Updated transfer detection rules",
    type: [CsvTransferRuleDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CsvTransferRuleDto)
  transferRules?: CsvTransferRuleDto[];
}

// --- Response DTOs ---

export class CsvHeadersResponseDto {
  @ApiProperty({ type: [String] })
  headers: string[];

  @ApiProperty({ description: "Sample data rows" })
  sampleRows: string[][];

  @ApiProperty()
  rowCount: number;

  @ApiProperty({
    type: [String],
    nullable: true,
    description:
      "Per column, the date format that reads the most of its values over the whole file, or null where none reads any",
  })
  columnDateFormats: (string | null)[];
}

export class ColumnMappingResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  columnMappings: Record<string, unknown>;

  @ApiProperty()
  transferRules: Record<string, unknown>[];

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
