/**
 * QIF (Quicken Interchange Format) Parser
 *
 * QIF Format Reference:
 * - Lines starting with ! indicate record type
 * - ^ is record separator
 * - D = Date
 * - T = Amount
 * - P = Payee
 * - M = Memo
 * - N = Number (cheque number) OR Action (for investment transactions)
 * - C = Cleared status (* or c = cleared, X or R = reconciled)
 * - L = Category (transfers start with []; in an investment section Microsoft
 *   Money writes "Category|[Account]", see parseMoneyActivityField)
 * - S = Split category
 * - E = Split memo
 * - $ = Split amount
 * - A = Address (multi-line)
 *
 * Investment-specific fields (!Type:Invst):
 * - Y = Security name/symbol
 * - I = Price per share
 * - Q = Quantity (number of shares)
 * - N = Action (Buy, Sell, Div, ReinvDiv, ShrsIn, ShrsOut, etc.)
 * - O = Commission
 */

import { applyQifClearedField } from "./qif-status.util";
import {
  isPlainAmount,
  normalizeAmountSeparators,
  parseQifAmount,
} from "./amount-separators.util";
import { QifRecordTracker } from "./qif-record-tracker";
import { isQifCashTransfer } from "./qif-cash-transfer-action";
import { qifActionUsesCategory } from "./qif-investment-actions";
import { isCalendarDate } from "../common/validators/is-calendar-date.validator";
import type { InvestmentChargeKind } from "../securities/entities/investment-transaction-charge.entity";
import type {
  CsvUnreadableAmountRow,
  CsvUnreadableDateRow,
} from "./csv-parser";

export interface QifTransaction {
  date: string;
  amount: number;
  payee: string;
  memo: string;
  number: string;
  cleared: boolean;
  reconciled: boolean;
  /**
   * True when the source marked the transaction as void / cancelled / deleted.
   * QIF itself has no void flag, so this is set for QIF-sourced transactions
   * only when a Microsoft Money "VOID " payee prefix is detected (see
   * `voidedByExport`); it may also be set by CSV imports that map a
   * reconciliation status column.
   */
  void?: boolean;
  /**
   * True when this row was voided by stripping a Microsoft Money "VOID " payee
   * prefix. Money exports voided transactions as $0.00 rows with the amount
   * dropped, so the importer flags these to append an explanatory note that
   * the original amount was lost in the export. Never set by CSV imports.
   */
  voidedByExport?: boolean;
  /**
   * The bank's own id for the row (OFX `FITID`). Set only by the OFX parser,
   * and absent when the row carries none; the import stores it as the row's
   * `externalId` (`ofx-external-id.ts`).
   */
  fitId?: string;
  category: string;
  tagNames?: string[];
  isTransfer: boolean;
  transferAccount: string;
  splits: QifSplit[];
  // Investment-specific fields
  security: string;
  action: string;
  price: number;
  quantity: number;
  commission: number;
  /**
   * The charge lines `commission` is the sum of, when the source states more
   * than one figure (a CSV tax column beside its commission column). Absent:
   * the commission is the row's one FEE line (spec 7.2).
   */
  charges?: { kind: InvestmentChargeKind; amount: number }[];
}

export interface QifSplit {
  category: string;
  tagNames?: string[];
  memo: string;
  amount: number;
  isTransfer: boolean;
  transferAccount: string;
}

export interface QifParseResult {
  accountType: string;
  accountName: string;
  transactions: QifTransaction[];
  categories: string[];
  transferAccounts: string[];
  /** Unique securities found in investment transactions */
  securities: string[];
  detectedDateFormat: string;
  /**
   * QIF parses: whether the dates prove `detectedDateFormat` (a part above 12
   * or an ISO shape); when false the order is the month-first default.
   */
  dateFormatConclusive?: boolean;
  sampleDates: string[];
  /** Opening balance extracted from the first "Opening Balance" record, if present */
  openingBalance: number | null;
  /** Date of the opening balance record */
  openingBalanceDate: string | null;
  /**
   * Present only for investment-mode CSV parses (see csv-parser.ts): action
   * classification counts and skip reporting for the wizard's preview step.
   * QIF and OFX parses never set it.
   */
  investmentSummary?: import("./csv-parser").CsvInvestmentSummary;
  /**
   * Every row (CSV) or record (QIF, OFX) left out because its date cannot be
   * read, in file order. QIF rows carry the line the record starts on, OFX
   * rows the 1-based position of the transaction block. The preview counts
   * them and the import records each as a skipped row.
   */
  unreadableDateRows?: import("./csv-parser").CsvUnreadableDateRow[];
  /**
   * Every row (CSV) or record (QIF, OFX) left out because its amount field
   * holds text that cannot be read as an amount, in file order. QIF rows
   * carry the line the record starts on, OFX rows the 1-based position of the
   * transaction block.
   * The preview counts them and the import records each as a skipped row.
   */
  unreadableAmountRows?: import("./csv-parser").CsvUnreadableAmountRow[];
  /**
   * Investment-mode CSV parses only: every row left out because its action
   * needs data the row does not carry, in file order. The preview counts them
   * in `investmentSummary.rejectedRows` and the import records each as a
   * skipped row.
   */
  rejectedInvestmentRows?: import("./csv-parser").CsvRejectedInvestmentRow[];
}

export type DateFormat =
  "MM/DD/YYYY" | "DD/MM/YYYY" | "YYYY-MM-DD" | "YYYY-DD-MM";

// Strip HTML angle brackets to prevent stored XSS from QIF content.
function stripHtml(value: string): string {
  return value.replace(/[<>]/g, "");
}

// Truncate a string to a maximum length to match database column limits.
function truncate(value: string, maxLength: number): string {
  const sanitized = stripHtml(value);
  return sanitized.length > maxLength
    ? sanitized.substring(0, maxLength)
    : sanitized;
}

// Microsoft Money exports voided transactions as $0.00 rows whose payee is
// prefixed with the literal word "VOID " (uppercase, followed by whitespace).
// QIF has no native void flag, so this is a lossy encoding: the real amount is
// dropped so the row never affects the imported balance. Recover the intent by
// stripping the prefix -- so the payee matches its non-voided counterparts
// instead of spawning a distinct "VOID ..." payee -- and flag the row so the
// importer marks it VOID and records that the amount was lost in the export.
const VOID_PAYEE_PREFIX = /^VOID\s+/;

// Detect and strip a Money "VOID " payee prefix, flagging the transaction when
// found. Returns the payee with the prefix removed (or unchanged when absent).
function stripVoidedPayeePrefix(
  tx: Partial<QifTransaction>,
  rawPayee: string,
): string {
  if (!VOID_PAYEE_PREFIX.test(rawPayee)) return rawPayee;
  tx.void = true;
  tx.voidedByExport = true;
  return rawPayee.replace(VOID_PAYEE_PREFIX, "").trim();
}

// Field length limits matching database column constraints
const FIELD_LIMITS = {
  PAYEE: 255, // transaction.payee_name VARCHAR(255), payee.name VARCHAR(255)
  MEMO: 5000, // transaction.description TEXT (capped for safety)
  REFERENCE_NUMBER: 100, // transaction.reference_number VARCHAR(100)
  CATEGORY: 255, // category.name VARCHAR(255)
  SECURITY: 255, // security.name VARCHAR(255)
} as const;

/**
 * Split a QIF file into lines whatever its line endings: Windows `\r\n`, Unix
 * `\n`, or the bare `\r` of classic Mac OS that Quicken for Mac's `.qmtf`
 * transfer files can carry. Splitting on `\n` alone would read a `\r`-only file
 * as one line and find no transactions in it.
 */
function splitQifLines(content: string): string[] {
  return content.split(/\r\n|\r|\n/);
}

/**
 * Section headers are matched whatever their case: Quicken for Mac writes
 * `!TYPE:Bank` and `!TYPE:Cat` where Windows Quicken and Money write
 * `!Type:Bank`. A case-sensitive check reads every such section as noise.
 */
const TYPE_HEADER = /^!Type:/i;
const ACCOUNT_HEADER = /^!Account/i;
const AUTOSWITCH_DIRECTIVE = /^!(?:Option|Clear):AutoSwitch/i;

const QIF_ACCOUNT_TYPES: Readonly<Record<string, string>> = {
  bank: "CHEQUING",
  cash: "CASH",
  ccard: "CREDIT_CARD",
  invst: "INVESTMENT",
  "oth a": "ASSET",
  "oth l": "LINE_OF_CREDIT",
};

/**
 * The Monize account type a QIF account type names, or `null` when the value
 * is blank or not one QIF defines. `null` is "unknown", never "chequing": the
 * importer asks the user rather than assume a classification.
 */
export function resolveQifAccountType(value: string): string | null {
  return QIF_ACCOUNT_TYPES[value.trim().toLowerCase()] ?? null;
}

export function parseQif(
  content: string,
  dateFormat?: DateFormat,
): QifParseResult {
  const lines = splitQifLines(content);
  const transactions: QifTransaction[] = [];
  const categoriesSet = new Set<string>();
  const transferAccountsSet = new Set<string>();
  const securitiesSet = new Set<string>();
  const rawDates: string[] = [];

  let accountType = "Bank";
  let accountName = "";
  let currentTransaction: Partial<QifTransaction> | null = null;
  let currentQRaw: string | null = null;
  // The account of a Money "Category|[Account]" field, settled at the record's end.
  let currentMoneyAccount: string | null = null;
  let currentSplits: QifSplit[] = [];
  let currentSplit: Partial<QifSplit> | null = null;
  // The open record's unreadable-amount state and the names it uses.
  const rec = new QifRecordTracker(parseQifQuantity, truncate);
  const unreadableAmountRows: CsvUnreadableAmountRow[] = [];
  const unreadableDateRows: CsvUnreadableDateRow[] = [];
  let openingBalance: number | null = null;
  let openingBalanceDate: string | null = null;
  let skippingSection = false;
  let inAccountSection = false;

  for (const [lineIndex, line] of lines.entries()) {
    if (!line.trim()) continue;

    const code = line[0];
    const value = line.slice(1).trim();

    // Account type headers
    if (TYPE_HEADER.test(line)) {
      const type = line.slice(6).trim();
      switch (type.toLowerCase()) {
        case "bank":
          accountType = "CHEQUING";
          skippingSection = false;
          break;
        case "cash":
          accountType = "CASH";
          skippingSection = false;
          break;
        case "ccard":
          accountType = "CREDIT_CARD";
          skippingSection = false;
          break;
        case "invst":
          accountType = "INVESTMENT";
          skippingSection = false;
          break;
        case "oth a":
          accountType = "ASSET";
          skippingSection = false;
          break;
        case "oth l":
          accountType = "LINE_OF_CREDIT";
          skippingSection = false;
          break;
        default: {
          // Known non-transaction sections: skip all lines until next transaction type
          const nonTransactionSections = [
            "cat",
            "class",
            "tag",
            "memorized",
            "security",
            "prices",
            "budget",
            "invitem",
            "template",
          ];
          if (nonTransactionSections.includes(type.toLowerCase())) {
            skippingSection = true;
          } else {
            // Truly unknown type: treat as OTHER but still parse transactions
            accountType = "OTHER";
            skippingSection = false;
          }
        }
      }
      continue;
    }

    // Account section: extract account name and type
    if (ACCOUNT_HEADER.test(line)) {
      inAccountSection = true;
      skippingSection = false;
      continue;
    }

    // Parse !Account section fields (N=name, T=type, ^=end)
    if (inAccountSection) {
      if (code === "N") {
        accountName = value;
      } else if (code === "T") {
        // Use account type from !Account only as fallback
        accountType = resolveQifAccountType(value) ?? accountType;
      } else if (code === "^") {
        inAccountSection = false;
      }
      continue;
    }

    // Skip lines in non-transaction sections (e.g., !Type:Cat, !Type:Memorized)
    if (skippingSection) continue;

    // Start new transaction
    if (code === "D" && !currentTransaction) {
      currentTransaction = {
        date: "",
        amount: 0,
        payee: "",
        memo: "",
        number: "",
        cleared: false,
        reconciled: false,
        category: "",
        tagNames: [],
        isTransfer: false,
        transferAccount: "",
        splits: [],
        // Investment-specific fields
        security: "",
        action: "",
        price: 0,
        quantity: 0,
        commission: 0,
      };
      currentQRaw = null;
      currentMoneyAccount = null;
      currentSplits = [];
      currentSplit = null;
      rec.start(lineIndex + 1);
    }

    if (!currentTransaction) continue;

    switch (code) {
      case "D": // Date
        rawDates.push(value);
        currentTransaction.date = parseQifDate(value, dateFormat);
        break;

      case "T": // Amount
      case "U": // Amount (alternative)
        // Exporters write a blank cash field on an investment record
        // (StkSplit, ShrsIn); on a cash record a blank T is unreadable.
        rec.setAmount(currentTransaction, value, accountType === "INVESTMENT");
        break;

      case "P": {
        // Payee. Strip a Money "VOID " prefix so voided rows match their
        // normal payee and get flagged for VOID status.
        const payee = stripVoidedPayeePrefix(currentTransaction, value);
        currentTransaction.payee = truncate(payee, FIELD_LIMITS.PAYEE);
        break;
      }

      case "M": // Memo
        currentTransaction.memo = truncate(value, FIELD_LIMITS.MEMO);
        break;

      case "N": // Number (cheque number) OR Action (for investment transactions)
        currentTransaction.number = truncate(
          value,
          FIELD_LIMITS.REFERENCE_NUMBER,
        );
        // For investment transactions, N is the action (Buy, Sell, Div, etc.)
        currentTransaction.action = value;
        break;

      case "C": // Cleared status (*/c = cleared, X/R = reconciled)
        applyQifClearedField(currentTransaction, value);
        break;

      case "L": {
        const moneyField =
          accountType === "INVESTMENT" ? parseMoneyActivityField(value) : null;
        if (moneyField) {
          currentTransaction.category = truncate(
            moneyField.category,
            FIELD_LIMITS.CATEGORY,
          );
          currentTransaction.tagNames = moneyField.tagNames;
          currentTransaction.isTransfer = false;
          currentTransaction.transferAccount = "";
          currentMoneyAccount = truncate(
            moneyField.account,
            FIELD_LIMITS.CATEGORY,
          );
          break;
        }
        currentMoneyAccount = null;

        // Category or Transfer (tags appended after / separator)
        const { category, tagNames, isTransfer, transferAccount } =
          parseCategoryOrTransfer(value);
        currentTransaction.category = truncate(category, FIELD_LIMITS.CATEGORY);
        currentTransaction.tagNames = tagNames;
        currentTransaction.isTransfer = isTransfer;
        currentTransaction.transferAccount = truncate(
          transferAccount,
          FIELD_LIMITS.CATEGORY,
        );

        if (isTransfer) {
          rec.transfers.add(truncate(transferAccount, FIELD_LIMITS.CATEGORY));
        } else if (category) {
          rec.categories.add(truncate(category, FIELD_LIMITS.CATEGORY));
        }
        break;
      }

      case "S": {
        // Split category (tags appended after / separator)
        // Save previous split if exists
        if (currentSplit && currentSplit.category !== undefined) {
          currentSplits.push(currentSplit as QifSplit);
        }

        const splitParsed = parseCategoryOrTransfer(value);
        currentSplit = {
          category: truncate(splitParsed.category, FIELD_LIMITS.CATEGORY),
          tagNames: splitParsed.tagNames,
          memo: "",
          amount: 0,
          isTransfer: splitParsed.isTransfer,
          transferAccount: truncate(
            splitParsed.transferAccount,
            FIELD_LIMITS.CATEGORY,
          ),
        };

        if (splitParsed.isTransfer) {
          rec.transfers.add(
            truncate(splitParsed.transferAccount, FIELD_LIMITS.CATEGORY),
          );
        } else if (splitParsed.category) {
          rec.categories.add(
            truncate(splitParsed.category, FIELD_LIMITS.CATEGORY),
          );
        }
        break;
      }

      case "E": // Split memo
        if (currentSplit) {
          currentSplit.memo = truncate(value, FIELD_LIMITS.MEMO);
        }
        break;

      case "$": // Split amount
        if (currentSplit) {
          currentSplit.amount = rec.amountOf(value, true);
        }
        break;

      // Investment-specific fields
      case "Y": // Security name/symbol
        currentTransaction.security = truncate(value, FIELD_LIMITS.SECURITY);
        if (value) {
          rec.securities.add(truncate(value, FIELD_LIMITS.SECURITY));
        }
        break;

      case "I": // Price per share
        currentTransaction.price = rec.amountOf(value, true);
        break;

      case "Q": // Quantity (number of shares, or split ratio for StkSplit)
        currentQRaw = value;
        currentTransaction.quantity = rec.quantityOf(value);
        break;

      case "O": // Commission
        currentTransaction.commission = rec.amountOf(value, true);
        break;

      case "^": // End of record
        // Save last split if exists
        if (currentSplit && currentSplit.category !== undefined) {
          currentSplits.push(currentSplit as QifSplit);
        }

        // For StkSplit, Quicken writes the ratio as (ratio*10) in Q with no
        // decimal point. We can't detect this when Q is read because N (the
        // action) may come later, so re-parse Q here once we know the action.
        if (
          currentQRaw !== null &&
          currentTransaction.action?.toLowerCase() === "stksplit"
        ) {
          currentTransaction.quantity = rec.quantityOf(currentQRaw, true);
        }

        rec.settleBad();

        settleMoneyActivityAccount(
          currentTransaction,
          currentMoneyAccount,
          rec.transfers,
          rec.categories,
        );

        if (!currentTransaction.date) {
          unreadableDateRows.push(
            rec.unreadableDateRow(
              currentTransaction,
              rawDates[rawDates.length - 1],
            ),
          );
        } else {
          rec.keepNames(categoriesSet, transferAccountsSet, securitiesSet);
          // Check if this is an Opening Balance record
          // Opening Balance records have Payee="Opening Balance" and typically a transfer category [AccountName]
          const isOpeningBalance =
            currentTransaction.payee?.toLowerCase() === "opening balance" ||
            (currentTransaction.isTransfer &&
              currentTransaction.payee
                ?.toLowerCase()
                .includes("opening balance"));

          if (rec.bad !== null) {
            unreadableAmountRows.push(rec.unreadableRow(currentTransaction));
          } else if (isOpeningBalance && openingBalance === null) {
            // Extract opening balance - don't add as a transaction
            openingBalance = currentTransaction.amount || 0;
            openingBalanceDate = currentTransaction.date;
          } else {
            currentTransaction.splits = currentSplits;
            transactions.push(currentTransaction as QifTransaction);
          }
        }

        currentTransaction = null;
        currentQRaw = null;
        currentMoneyAccount = null;
        currentSplits = [];
        currentSplit = null;
        break;
    }
  }

  // Handle last transaction if file doesn't end with ^
  if (currentTransaction && !currentTransaction.date) {
    rec.settleBad();
    unreadableDateRows.push(
      rec.unreadableDateRow(currentTransaction, rawDates[rawDates.length - 1]),
    );
  } else if (currentTransaction) {
    if (
      currentQRaw !== null &&
      currentTransaction.action?.toLowerCase() === "stksplit"
    ) {
      currentTransaction.quantity = rec.quantityOf(currentQRaw, true);
    }
    rec.settleBad();
    settleMoneyActivityAccount(
      currentTransaction,
      currentMoneyAccount,
      rec.transfers,
      rec.categories,
    );
    rec.keepNames(categoriesSet, transferAccountsSet, securitiesSet);
    if (currentSplit && currentSplit.category !== undefined) {
      currentSplits.push(currentSplit as QifSplit);
    }
    if (rec.bad !== null) {
      unreadableAmountRows.push(rec.unreadableRow(currentTransaction));
    } else {
      currentTransaction.splits = currentSplits;
      transactions.push(currentTransaction as QifTransaction);
    }
  }

  // Dates are read under the file's own format, so a date is judged
  // readable only once that format is known: parse again under it.
  if (!dateFormat) return parseQif(content, detectDateFormat(rawDates));
  const detectedDateFormat = dateFormat;

  // Get sample dates for UI display (unique, up to 3)
  const sampleDates = [
    ...new Set(rawDates.filter((d) => parseQifDate(d, dateFormat) !== "")),
  ].slice(0, 3);

  return {
    accountType,
    accountName,
    transactions,
    categories: Array.from(categoriesSet).sort(),
    transferAccounts: Array.from(transferAccountsSet).sort(),
    securities: Array.from(securitiesSet).sort(),
    detectedDateFormat,
    dateFormatConclusive: isConclusiveDateFormat(rawDates),
    sampleDates,
    openingBalance,
    openingBalanceDate,
    ...(unreadableDateRows.length > 0 ? { unreadableDateRows } : {}),
    ...(unreadableAmountRows.length > 0 ? { unreadableAmountRows } : {}),
  };
}

function normalizeDateSeparators(dateStr: string): string {
  // Remove wrapping quotes and trim
  let normalized = dateStr.replace(/^['"]|['"]$/g, "").trim();
  // Normalize apostrophe/quote used as date separator to '/'
  // Handles formats like DD/MM'YYYY, M/D'YY, and M/D' Y (space-padded single-digit year)
  normalized = normalized.replace(/(\d)\s*['"]\s*(\d)/g, "$1/$2");
  // Strip spaces around date separators (Quicken pads single-digit days: "2/ 4/19")
  normalized = normalized.replace(/\s*([/-])\s*/g, "$1");
  // A dot between digits (DD.MM.YYYY) is a date separator too.
  normalized = normalized.replace(/(\d)\s*\.\s*(?=\d)/g, "$1/");
  // A compact YYYYMMDD reads as YYYY-MM-DD.
  return normalized.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
}

/** True when some order reads the (separator-normalised) date. */
function readableInAnyOrder(d: string): boolean {
  return (
    ["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD", "YYYY-DD-MM"] as const
  ).some((f) => parseQifDate(d, f) !== "");
}

/** True when a readable date has a part above 12 or an ISO shape, so the order is not a guess. */
function isConclusiveDateFormat(dates: string[]): boolean {
  return dates
    .map(normalizeDateSeparators)
    .filter(readableInAnyOrder)
    .some((d) => {
      if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(d)) return true;
      const m = d.match(/^(\d{1,2})[-/](\d{1,2})[-/]\d{1,4}$/);
      return m !== null && (Number(m[1]) > 12 || Number(m[2]) > 12);
    });
}

function detectDateFormat(dates: string[]): DateFormat {
  if (dates.length === 0) return "MM/DD/YYYY";

  // Normalize separators so apostrophe formats (e.g. DD/MM'YYYY) are handled
  // A date no order can read (13/45/2026) says nothing about the file's order.
  const normalizedDates = dates
    .map(normalizeDateSeparators)
    .filter(readableInAnyOrder);
  if (normalizedDates.length === 0) return "MM/DD/YYYY";

  // Check for YYYY-MM-DD or YYYY-DD-MM format (ISO-like)
  const isoMatch = normalizedDates[0]?.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/,
  );
  if (isoMatch) {
    const [, , part2, part3] = isoMatch;
    const p2 = parseInt(part2);
    const p3 = parseInt(part3);

    // If second part > 12, it's likely the day (YYYY-DD-MM)
    if (p2 > 12) return "YYYY-DD-MM";
    // If third part > 12, it's likely the day (YYYY-MM-DD)
    if (p3 > 12) return "YYYY-MM-DD";

    // Check all dates to disambiguate
    for (const date of normalizedDates) {
      const m = date.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
      if (m) {
        if (parseInt(m[2]) > 12) return "YYYY-DD-MM";
        if (parseInt(m[3]) > 12) return "YYYY-MM-DD";
      }
    }

    // Default to YYYY-MM-DD for ISO-like formats
    return "YYYY-MM-DD";
  }

  // Check for MM/DD/YYYY or DD/MM/YYYY format
  for (const date of normalizedDates) {
    const match = date.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{1,4})$/);
    if (match) {
      const [, part1, part2] = match;
      const p1 = parseInt(part1);
      const p2 = parseInt(part2);

      // If first part > 12, it must be DD/MM/YYYY
      if (p1 > 12) return "DD/MM/YYYY";
      // If second part > 12, it must be MM/DD/YYYY
      if (p2 > 12) return "MM/DD/YYYY";
    }
  }

  // Default to MM/DD/YYYY (most common in QIF files)
  return "MM/DD/YYYY";
}

/** YYYY-MM-DD, or "" when the text is no date of the calendar. */
function checkedDate(year: string, month: string, day: string): string {
  const date = `${year}-${month}-${day}`;
  return Number(year) >= 1 && isCalendarDate(date) ? date : "";
}

const MONTH_ABBREVIATIONS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const FULL_MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** 1-12 for an English month name (full, 3 letters or "sept"); else 0. */
function englishMonth(name: string): number {
  const n = name.toLowerCase();
  if (n === "sept") return 9;
  const i =
    n.length === 3
      ? MONTH_ABBREVIATIONS.indexOf(n)
      : FULL_MONTH_NAMES.indexOf(n);
  return i + 1;
}

// A space, comma or hyphen (or a run of them) between the parts of a date.
const NAMED_MDY = /^([A-Za-z]{3,9})\.?[\s,-]+(\d{1,2})[\s,-]+(\d{4}|\d{2})$/;
const NAMED_DMY = /^(\d{1,2})[\s,-]+([A-Za-z]{3,9})\.?[\s,-]+(\d{4}|\d{2})$/;
const NAMED_YMD = /^(\d{4})[\s,-]+([A-Za-z]{3,9})\.?[\s,-]+(\d{1,2})$/;

/**
 * An English month name in any order PostgreSQL reads ("January 15, 2026",
 * "15-Jan-26", "2026-Jan-15", "Sept 15 2026"); "" when it is none of them. A
 * two-digit year pivots at 50 as the numeric dates do.
 */
function parseNamedMonthDate(dateStr: string): string {
  if (dateStr.length > 40) return "";
  let name: string, day: string, year: string;
  let m: RegExpMatchArray | null;
  if ((m = dateStr.match(NAMED_MDY))) [, name, day, year] = m;
  else if ((m = dateStr.match(NAMED_DMY))) [, day, name, year] = m;
  else if ((m = dateStr.match(NAMED_YMD))) [, year, name, day] = m;
  else return "";
  const month = englishMonth(name);
  if (!month) return "";
  if (year.length === 2) {
    year = `${Number(year) > 50 ? 19 : 20}${year}`;
  }
  return checkedDate(
    year,
    String(month).padStart(2, "0"),
    day.padStart(2, "0"),
  );
}

function parseQifDate(dateStr: string, format?: DateFormat): string {
  dateStr = normalizeDateSeparators(dateStr);

  const named = parseNamedMonthDate(dateStr);
  if (named) return named;

  // Try YYYY-MM-DD or YYYY-DD-MM format (ISO-like)
  let match = dateStr.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (match) {
    const [, year, part2, part3] = match;

    let month: string, day: string;
    if (format === "YYYY-DD-MM") {
      day = part2.padStart(2, "0");
      month = part3.padStart(2, "0");
    } else {
      // Default to YYYY-MM-DD
      month = part2.padStart(2, "0");
      day = part3.padStart(2, "0");
    }

    return checkedDate(year, month, day);
  }

  // Try MM/DD/YYYY or DD/MM/YYYY format (1-4 digit years)
  match = dateStr.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{1,4})$/);
  if (match) {
    const [, part1, part2, yearRaw] = match;
    let year = yearRaw;

    // Convert 1 or 2-digit year to 4-digit
    if (year.length <= 2) {
      const yearNum = parseInt(year);
      year =
        yearNum > 50
          ? `19${year.padStart(2, "0")}`
          : `20${year.padStart(2, "0")}`;
    }

    let month: string, day: string;
    if (format === "DD/MM/YYYY") {
      day = part1.padStart(2, "0");
      month = part2.padStart(2, "0");
    } else {
      // Default to MM/DD/YYYY
      month = part1.padStart(2, "0");
      day = part2.padStart(2, "0");
    }

    return checkedDate(year, month, day);
  }

  // Never invent a date: the record is reported as unreadable.
  return "";
}

/**
 * Parse a QIF investment "Q" (quantity) field. Format varies by action and
 * QIF writer:
 *
 *   - For share-count fields (Buy, Sell, etc.), Q is a plain number of
 *     shares, possibly fractional.
 *   - For StkSplit, Quicken's QIF writer encodes the new-shares-per-old
 *     ratio multiplied by 10 as an integer. So a 2-for-1 forward split is
 *     stored as `Q20` (ratio 2.0), a 1-for-3 forward split as `Q30` (3.0),
 *     a 2-to-1 reverse split as `Q5` (0.5), and a 5-to-1 reverse as `Q2`
 *     (0.2). See Monize's docs for the reference.
 *   - Other QIF writers sometimes use "N:M" or "N/M" ratio notation for
 *     splits (e.g. "2:1" for 2-for-1) or a plain decimal (e.g. "2.0").
 *
 * Returns the resolved decimal ratio (for splits) or share count (for
 * everything else), or null when the value can't be parsed.
 *
 * `isSplit` toggles the Quicken tenths-decoding so we don't accidentally
 * divide a plain share count by 10 on Buy/Sell rows.
 */
function parseQifQuantity(
  value: string,
  isSplit: boolean = false,
): number | null {
  const trimmed = value.trim();
  const ratioMatch = trimmed.match(
    /^(-?\d+(?:\.\d+)?)\s*[:/]\s*(-?\d+(?:\.\d+)?)$/,
  );
  if (ratioMatch) {
    const numerator = parseFloat(ratioMatch[1]);
    const denominator = parseFloat(ratioMatch[2]);
    if (!isNaN(numerator) && !isNaN(denominator) && denominator !== 0) {
      return numerator / denominator;
    }
    return null;
  }
  const parsed = parseQifAmount(trimmed);
  if (parsed === null) return null;
  // Quicken's integer-only StkSplit encoding: the Q field holds the ratio
  // scaled by 10, with no decimal point. When we see a split whose Q value
  // looks like a bare integer (no decimal, no sign), divide by 10 to get
  // the real ratio. Signed or decimal values are treated as literal ratios
  // so manually-written QIF with "Q0.5" or "Q2.0" keeps its natural meaning.
  if (isSplit && /^\d+$/.test(trimmed)) {
    return parsed / 10;
  }
  return parsed;
}

function parseCategoryOrTransfer(value: string): {
  category: string;
  tagNames: string[];
  isTransfer: boolean;
  transferAccount: string;
} {
  // Quicken uses "--Split--" as a placeholder for split transactions; treat as empty
  if (value.toLowerCase() === "--split--") {
    return {
      category: "",
      tagNames: [],
      isTransfer: false,
      transferAccount: "",
    };
  }

  // Transfers are denoted by [Account Name]
  // Tags can also appear on transfers: [Account Name]/TagName
  // Use a negated character class [^\]]+ (instead of .+) to avoid the
  // ambiguity that causes polynomial backtracking on pathological inputs
  // like '[a]a]a]...' (CWE-1333).
  const transferMatch = value.match(/^\[([^\]]+)\](.*)$/);
  if (transferMatch) {
    const tagNames = extractTagNames(transferMatch[2]);
    return {
      category: "",
      tagNames,
      isTransfer: true,
      transferAccount: transferMatch[1],
    };
  }

  // Category might have subcategory separated by :
  // Tags are appended after the category/subcategory separated by /
  // e.g., "Food:Groceries/TagA/TagB" or "Food/Tag" or just "Food"
  const { category, tagNames } = extractCategoryAndTags(value);
  return {
    category,
    tagNames,
    isTransfer: false,
    transferAccount: "",
  };
}

/**
 * Microsoft Money writes an investment activity's income or expense category
 * and the account its cash moved through as one field:
 * "Investment Income:Dividends|[Checking]". Returns the category, the account
 * and any tags written on either side, or `null` when the field is not of that
 * form. The category is what a Quicken `L` line names: a distribution's income
 * category, a cash-only row's category. Read only in an investment section;
 * whether the account is used waits for the record's action
 * (`settleMoneyActivityAccount`).
 */
function parseMoneyActivityField(
  value: string,
): { category: string; account: string; tagNames: string[] } | null {
  const pipeIndex = value.indexOf("|");
  if (pipeIndex === -1) return null;
  const transferMatch = value
    .slice(pipeIndex + 1)
    .trim()
    .match(/^\[([^\]]+)\](.*)$/);
  if (!transferMatch) return null;
  const categoryHalf = extractCategoryAndTags(value.slice(0, pipeIndex).trim());
  return {
    category: categoryHalf.category,
    account: transferMatch[1],
    tagNames: [...categoryHalf.tagNames, ...extractTagNames(transferMatch[2])],
  };
}

/**
 * Settle a Money "Category|[Account]" field once the record is complete, since
 * its N (action) line may follow the L line. The account becomes the row's
 * transfer, and joins the file's transfer accounts, only when the import
 * writes the row as a cash transfer (`isQifCashTransfer`). On any other
 * activity (DivX, SellX, MiscInc, ...) the import ignores the account, so
 * listing it would only have the wizard create an account nothing uses.
 *
 * The category half is kept, and joins the file's categories for mapping,
 * only where the import writes the row with it (`qifActionUsesCategory`): a
 * distribution's income category, a cash-only row's category. A transfer, a
 * SellX or a BuyX ignores it, so it is dropped there for the same reason.
 */
function settleMoneyActivityAccount(
  tx: Partial<QifTransaction>,
  account: string | null,
  transferAccounts: Set<string>,
  categories: Set<string>,
): void {
  if (account === null) return;
  if (!isQifCashTransfer(tx.action ?? "", account)) {
    if (!qifActionUsesCategory(tx.action ?? "")) tx.category = "";
    if (tx.category) categories.add(tx.category);
    return;
  }
  tx.category = "";
  tx.isTransfer = true;
  tx.transferAccount = account;
  transferAccounts.add(account);
}

/**
 * Extract tag names from a string that starts with / separator.
 * Quicken separates tags with both / and : (colon) characters.
 * e.g., "/TagA/TagB" -> ["TagA", "TagB"]
 * e.g., "/TagA:TagB" -> ["TagA", "TagB"]
 * e.g., "/TagA:TagB/TagC" -> ["TagA", "TagB", "TagC"]
 * e.g., "" -> []
 */
function extractTagNames(suffix: string): string[] {
  if (!suffix) return [];
  // Split by / and : to handle both Quicken tag separator formats,
  // strip HTML for XSS safety
  return suffix
    .split(/[/:]/)
    .map((s) => stripHtml(s.trim()))
    .filter((s) => s.length > 0);
}

/**
 * Extract category and tag names from a QIF category field.
 * Tags are separated from the category by / (forward slash).
 * Multiple tags can be separated by / or : (Quicken uses both).
 * e.g., "Food:Groceries/TagA/TagB" -> { category: "Food:Groceries", tagNames: ["TagA", "TagB"] }
 * e.g., "Food:Groceries/TagA:TagB" -> { category: "Food:Groceries", tagNames: ["TagA", "TagB"] }
 * e.g., "Food/Tag" -> { category: "Food", tagNames: ["Tag"] }
 * e.g., "Food:Groceries" -> { category: "Food:Groceries", tagNames: [] }
 */
function extractCategoryAndTags(value: string): {
  category: string;
  tagNames: string[];
} {
  const slashIndex = value.indexOf("/");
  if (slashIndex === -1) {
    return { category: value, tagNames: [] };
  }

  const category = value.substring(0, slashIndex);
  const tagNames = extractTagNames(value.substring(slashIndex));
  return { category, tagNames };
}

// --- Multi-account QIF support ---

/**
 * A category definition parsed from a !Type:Cat section.
 */
export interface QifCategoryDef {
  name: string;
  description: string;
  isIncome: boolean;
  taxRelated: boolean;
  taxSchedule: string;
}

/**
 * A tag definition parsed from a !Type:Tag section.
 */
export interface QifTagDef {
  name: string;
  description: string;
}

/**
 * A block of transactions belonging to one account, parsed from
 * an !Account + !Type:xxx pair in a multi-account QIF file, or an account
 * the file's !Account catalog defines without any transactions.
 *
 * `accountType` is `null` when neither the section header, the account's own
 * definition nor the catalog names a type QIF defines; the importer refuses to
 * create such an account until the user has chosen its type.
 */
export interface QifAccountBlock {
  accountName: string;
  accountType: string | null;
  description: string;
  creditLimit: number | null;
  transactions: QifTransaction[];
  categories: string[];
  transferAccounts: string[];
  securities: string[];
  openingBalance: number | null;
  openingBalanceDate: string | null;
  /** Records left out because an amount field cannot be read (see QifParseResult). */
  unreadableAmountRows?: CsvUnreadableAmountRow[];
  /** Records left out because the date cannot be read (see QifParseResult). */
  unreadableDateRows?: CsvUnreadableDateRow[];
}

/**
 * One account definition from an !Account section. A Quicken export lists
 * every account in one AutoSwitch catalog before the transaction sections.
 */
interface QifAccountDef {
  name: string;
  type: string | null;
  description: string;
  creditLimit: number | null;
}

/**
 * Full parse result for multi-account QIF files (Quicken full export).
 */
export interface QifFullParseResult {
  categoryDefs: QifCategoryDef[];
  tagDefs: QifTagDef[];
  accountBlocks: QifAccountBlock[];
  detectedDateFormat: DateFormat;
  sampleDates: string[];
  isMultiAccount: boolean;
}

/**
 * Detect whether a QIF file contains multiple accounts.
 * A file is multi-account if it has multiple !Account sections
 * or a !Type:Cat section (Quicken full export indicator).
 */
export function isMultiAccountQif(content: string): boolean {
  const accountMatches = content.match(/^!Account[ \t]*$/gim);
  if (accountMatches && accountMatches.length > 1) return true;
  if (/^!Type:Cat\s*$/im.test(content)) return true;
  return false;
}

/**
 * Parse a multi-account QIF file (Quicken full export).
 * Extracts category definitions from !Type:Cat sections,
 * groups transactions by !Account blocks, and ignores
 * !Type:Class and !Type:Memorized sections.
 *
 * The existing parseQif() is intentionally left unchanged
 * to preserve Microsoft Money single-account import behavior.
 */
export function parseQifFull(
  content: string,
  dateFormat?: DateFormat,
): QifFullParseResult {
  const lines = splitQifLines(content);
  const categoryDefs: QifCategoryDef[] = [];
  const tagDefs: QifTagDef[] = [];
  const accountBlocks: QifAccountBlock[] = [];
  const rawDates: string[] = [];

  // Current category definition being built
  let currentCatDef: Partial<QifCategoryDef> | null = null;

  // Current tag definition being built
  let currentTagDef: Partial<QifTagDef> | null = null;
  let inTagSection = false;

  // Current account block being built
  let currentBlock: QifAccountBlock | null = null;

  // Per-block state
  let currentTransaction: Partial<QifTransaction> | null = null;
  let currentQRaw: string | null = null;
  // The account of a Money "Category|[Account]" field, settled at the record's end.
  let currentMoneyAccount: string | null = null;
  let currentSplits: QifSplit[] = [];
  let currentSplit: Partial<QifSplit> | null = null;
  // See parseQif: the open record's unreadable-amount state and its names.
  const rec = new QifRecordTracker(parseQifQuantity, truncate);
  let blockUnreadableAmountRows: CsvUnreadableAmountRow[] = [];
  let blockUnreadableDateRows: CsvUnreadableDateRow[] = [];
  let blockCategoriesSet = new Set<string>();
  let blockTransferAccountsSet = new Set<string>();
  let blockSecuritiesSet = new Set<string>();
  let blockOpeningBalance: number | null = null;
  let blockOpeningBalanceDate: string | null = null;
  let blockRawDates: string[] = [];
  let blockTransactionRawDates: string[] = [];

  let inCatSection = false;
  let inAccountSection = false;
  let skippingSection = false;
  let pendingAccountName = "";
  let pendingAccountType: string | null = null;
  let pendingAccountDesc = "";
  let pendingAccountLimit: number | null = null;
  // Set at a `^` inside an !Account section: the next field starts the next
  // definition of a catalog, while a !Type: header still reads this one.
  let pendingAccountClosed = false;
  // Every account an !Account section defines, by name, merged across repeats.
  const accountCatalog = new Map<string, QifAccountDef>();

  function recordAccountDef(): void {
    if (!pendingAccountName) return;
    const known = accountCatalog.get(pendingAccountName);
    accountCatalog.set(pendingAccountName, {
      name: pendingAccountName,
      type: pendingAccountType ?? known?.type ?? null,
      description: pendingAccountDesc || known?.description || "",
      creditLimit: pendingAccountLimit ?? known?.creditLimit ?? null,
    });
  }

  function resetPendingAccount(): void {
    pendingAccountName = "";
    pendingAccountType = null;
    pendingAccountDesc = "";
    pendingAccountLimit = null;
    pendingAccountClosed = false;
  }

  function finalizeBlock(): void {
    if (!currentBlock) return;

    // Finalize last transaction if present
    if (currentTransaction && !currentTransaction.date) {
      rec.settleBad();
      blockUnreadableDateRows.push(
        rec.unreadableDateRow(
          currentTransaction,
          blockRawDates[blockRawDates.length - 1],
        ),
      );
    } else if (currentTransaction) {
      if (currentSplit && currentSplit.category !== undefined) {
        currentSplits.push(currentSplit as QifSplit);
      }

      if (
        currentQRaw !== null &&
        currentTransaction.action?.toLowerCase() === "stksplit"
      ) {
        currentTransaction.quantity = rec.quantityOf(currentQRaw, true);
      }

      rec.settleBad();

      settleMoneyActivityAccount(
        currentTransaction,
        currentMoneyAccount,
        rec.transfers,
        rec.categories,
      );
      rec.keepNames(
        blockCategoriesSet,
        blockTransferAccountsSet,
        blockSecuritiesSet,
      );

      const isOB =
        currentTransaction.payee?.toLowerCase() === "opening balance" ||
        (currentTransaction.isTransfer &&
          currentTransaction.payee?.toLowerCase().includes("opening balance"));

      if (rec.bad !== null) {
        blockUnreadableAmountRows.push(rec.unreadableRow(currentTransaction));
      } else if (isOB && blockOpeningBalance === null) {
        blockOpeningBalance = currentTransaction.amount || 0;
        blockOpeningBalanceDate = currentTransaction.date ?? null;
      } else {
        currentTransaction.splits = currentSplits;
        currentBlock.transactions.push(currentTransaction as QifTransaction);
        blockTransactionRawDates.push(blockRawDates[blockRawDates.length - 1]);
      }
    }

    currentBlock.categories = Array.from(blockCategoriesSet).sort();
    currentBlock.transferAccounts = Array.from(blockTransferAccountsSet).sort();
    currentBlock.securities = Array.from(blockSecuritiesSet).sort();
    currentBlock.openingBalance = blockOpeningBalance;
    currentBlock.openingBalanceDate = blockOpeningBalanceDate;
    if (blockUnreadableAmountRows.length > 0) {
      currentBlock.unreadableAmountRows = blockUnreadableAmountRows;
    }
    if (blockUnreadableDateRows.length > 0) {
      currentBlock.unreadableDateRows = blockUnreadableDateRows;
    }
    accountBlocks.push(currentBlock);

    // Reset per-block state
    currentTransaction = null;
    currentQRaw = null;
    currentMoneyAccount = null;
    currentSplits = [];
    currentSplit = null;
    blockCategoriesSet = new Set();
    blockTransferAccountsSet = new Set();
    blockSecuritiesSet = new Set();
    blockOpeningBalance = null;
    blockOpeningBalanceDate = null;
    blockRawDates = [];
    blockTransactionRawDates = [];
    blockUnreadableAmountRows = [];
    blockUnreadableDateRows = [];
    rec.start(0);
  }

  for (const [lineIndex, line] of lines.entries()) {
    if (!line.trim()) continue;

    const code = line[0];
    const value = line.slice(1).trim();

    // Ignore AutoSwitch directives
    if (AUTOSWITCH_DIRECTIVE.test(line)) {
      continue;
    }

    // --- Section headers (must be checked before inCatSection/inAccountSection) ---

    // Any !Type: or !Account header exits the current cat/account section
    if (TYPE_HEADER.test(line) || ACCOUNT_HEADER.test(line)) {
      // Flush pending category def if we were in a cat section
      if (inCatSection && currentCatDef && currentCatDef.name) {
        categoryDefs.push({
          name: truncate(currentCatDef.name, FIELD_LIMITS.CATEGORY),
          description: currentCatDef.description || "",
          isIncome: currentCatDef.isIncome || false,
          taxRelated: currentCatDef.taxRelated || false,
          taxSchedule: currentCatDef.taxSchedule || "",
        });
        currentCatDef = null;
      }
      // Flush pending tag def if we were in a tag section
      if (inTagSection && currentTagDef && currentTagDef.name) {
        tagDefs.push({
          name: truncate(currentTagDef.name, FIELD_LIMITS.CATEGORY),
          description: currentTagDef.description || "",
        });
        currentTagDef = null;
      }
      inCatSection = false;
      inTagSection = false;
      inAccountSection = false;
      skippingSection = false;
    }

    // --- !Type:Cat section start ---
    if (/^!Type:Cat\s*$/i.test(line)) {
      inCatSection = true;
      currentCatDef = null;
      continue;
    }

    if (inCatSection) {
      if (code === "N") {
        // Start new category def (save previous if present)
        if (currentCatDef && currentCatDef.name) {
          categoryDefs.push({
            name: truncate(currentCatDef.name, FIELD_LIMITS.CATEGORY),
            description: currentCatDef.description || "",
            isIncome: currentCatDef.isIncome || false,
            taxRelated: currentCatDef.taxRelated || false,
            taxSchedule: currentCatDef.taxSchedule || "",
          });
        }
        currentCatDef = { name: stripHtml(value) };
      } else if (code === "D" && currentCatDef) {
        currentCatDef.description = stripHtml(value);
      } else if (code === "I" && currentCatDef) {
        currentCatDef.isIncome = true;
      } else if (code === "E" && currentCatDef) {
        currentCatDef.isIncome = false;
      } else if (code === "T" && currentCatDef) {
        currentCatDef.taxRelated = true;
      } else if (code === "R" && currentCatDef) {
        currentCatDef.taxSchedule = stripHtml(value);
      } else if (code === "^") {
        if (currentCatDef && currentCatDef.name) {
          categoryDefs.push({
            name: truncate(currentCatDef.name, FIELD_LIMITS.CATEGORY),
            description: currentCatDef.description || "",
            isIncome: currentCatDef.isIncome || false,
            taxRelated: currentCatDef.taxRelated || false,
            taxSchedule: currentCatDef.taxSchedule || "",
          });
        }
        currentCatDef = null;
      }
      continue;
    }

    // --- !Type:Tag section ---
    if (inTagSection) {
      if (code === "N") {
        // Start new tag def (save previous if present)
        if (currentTagDef && currentTagDef.name) {
          tagDefs.push({
            name: truncate(currentTagDef.name, FIELD_LIMITS.CATEGORY),
            description: currentTagDef.description || "",
          });
        }
        currentTagDef = { name: stripHtml(value) };
      } else if (code === "D" && currentTagDef) {
        currentTagDef.description = stripHtml(value);
      } else if (code === "^") {
        if (currentTagDef && currentTagDef.name) {
          tagDefs.push({
            name: truncate(currentTagDef.name, FIELD_LIMITS.CATEGORY),
            description: currentTagDef.description || "",
          });
        }
        currentTagDef = null;
      }
      continue;
    }

    // --- !Account section ---
    if (ACCOUNT_HEADER.test(line)) {
      // Finalize previous block if we were in one
      finalizeBlock();
      currentBlock = null;

      inAccountSection = true;
      resetPendingAccount();
      continue;
    }

    // An !Account section holds one definition, or a whole catalog of them
    // separated by `^`; it lasts until the next header.
    if (inAccountSection) {
      if (code === "^") {
        // Don't create a block yet; wait for !Type:xxx to confirm it's
        // transactional. The catalog keeps the definition either way.
        recordAccountDef();
        pendingAccountClosed = true;
        continue;
      }
      if (pendingAccountClosed) resetPendingAccount();
      if (code === "N") {
        pendingAccountName = truncate(value, FIELD_LIMITS.CATEGORY);
      } else if (code === "T") {
        pendingAccountType = resolveQifAccountType(value);
      } else if (code === "D") {
        pendingAccountDesc = truncate(value, FIELD_LIMITS.MEMO);
      } else if (code === "L") {
        // The first numeric token is the limit, whatever text surrounds it
        // ("Fr. 5000", "5000 (2 cards)", "1,000,000 CAD"); it is normalised
        // like any amount, and a token that is not a plain number is unknown.
        let token = value.match(/[-+]?\d[\d.,]*/)?.[0] ?? "";
        // A trailing separator ends the sentence, not the number ("5000.").
        while (token.endsWith(".") || token.endsWith(",")) {
          token = token.slice(0, -1);
        }
        const limitText = token ? normalizeAmountSeparators(token) : "";
        pendingAccountLimit = isPlainAmount(limitText)
          ? parseFloat(limitText)
          : null;
      }
      continue;
    }

    // --- !Type: headers ---
    if (TYPE_HEADER.test(line)) {
      const type = line.slice(6).trim().toLowerCase();
      const nonTransactionSections = [
        "cat",
        "class",
        "tag",
        "memorized",
        "security",
        "prices",
        "budget",
        "invitem",
        "template",
      ];

      if (nonTransactionSections.includes(type)) {
        if (type === "cat") {
          inCatSection = true;
        } else if (type === "tag") {
          inTagSection = true;
          currentTagDef = null;
        } else {
          skippingSection = true;
        }
        continue;
      }

      // Transaction-bearing type: create a new account block. The section
      // header decides the type, then the account's own definition, then
      // the catalog's; none of them naming one leaves it unknown.
      const catalogDef = accountCatalog.get(pendingAccountName);
      const resolvedType =
        resolveQifAccountType(type) ??
        pendingAccountType ??
        catalogDef?.type ??
        null;

      // Finalize previous block if still open
      finalizeBlock();

      currentBlock = {
        accountName: pendingAccountName,
        accountType: resolvedType,
        description: pendingAccountDesc || catalogDef?.description || "",
        creditLimit: pendingAccountLimit ?? catalogDef?.creditLimit ?? null,
        transactions: [],
        categories: [],
        transferAccounts: [],
        securities: [],
        openingBalance: null,
        openingBalanceDate: null,
      };
      skippingSection = false;
      continue;
    }

    // Skip non-transaction sections
    if (skippingSection) continue;

    // --- Transaction fields (same logic as parseQif) ---
    if (!currentBlock) continue;

    // Start new transaction on D field
    if (code === "D" && !currentTransaction) {
      currentTransaction = {
        date: "",
        amount: 0,
        payee: "",
        memo: "",
        number: "",
        cleared: false,
        reconciled: false,
        category: "",
        tagNames: [],
        isTransfer: false,
        transferAccount: "",
        splits: [],
        security: "",
        action: "",
        price: 0,
        quantity: 0,
        commission: 0,
      };
      currentQRaw = null;
      currentMoneyAccount = null;
      currentSplits = [];
      currentSplit = null;
      rec.start(lineIndex + 1);
    }

    if (!currentTransaction) continue;

    switch (code) {
      case "D":
        rawDates.push(value);
        blockRawDates.push(value);
        currentTransaction.date = parseQifDate(value, dateFormat);
        break;

      case "T":
      case "U":
        rec.setAmount(
          currentTransaction,
          value,
          currentBlock.accountType === "INVESTMENT",
        );
        break;

      case "P": {
        // Payee. Strip a Money "VOID " prefix so voided rows match their
        // normal payee and get flagged for VOID status (see parseQif).
        const payee = stripVoidedPayeePrefix(currentTransaction, value);
        currentTransaction.payee = truncate(payee, FIELD_LIMITS.PAYEE);
        break;
      }

      case "M":
        currentTransaction.memo = truncate(value, FIELD_LIMITS.MEMO);
        break;

      case "N":
        currentTransaction.number = truncate(
          value,
          FIELD_LIMITS.REFERENCE_NUMBER,
        );
        currentTransaction.action = value;
        break;

      case "C":
        applyQifClearedField(currentTransaction, value);
        break;

      case "L": {
        const moneyField =
          currentBlock.accountType === "INVESTMENT"
            ? parseMoneyActivityField(value)
            : null;
        if (moneyField) {
          currentTransaction.category = truncate(
            moneyField.category,
            FIELD_LIMITS.CATEGORY,
          );
          currentTransaction.tagNames = moneyField.tagNames;
          currentTransaction.isTransfer = false;
          currentTransaction.transferAccount = "";
          currentMoneyAccount = truncate(
            moneyField.account,
            FIELD_LIMITS.CATEGORY,
          );
          break;
        }
        currentMoneyAccount = null;

        const { category, tagNames, isTransfer, transferAccount } =
          parseCategoryOrTransfer(value);
        currentTransaction.category = truncate(category, FIELD_LIMITS.CATEGORY);
        currentTransaction.tagNames = tagNames;
        currentTransaction.isTransfer = isTransfer;
        currentTransaction.transferAccount = truncate(
          transferAccount,
          FIELD_LIMITS.CATEGORY,
        );

        if (isTransfer) {
          rec.transfers.add(truncate(transferAccount, FIELD_LIMITS.CATEGORY));
        } else if (category) {
          rec.categories.add(truncate(category, FIELD_LIMITS.CATEGORY));
        }
        break;
      }

      case "S": {
        if (currentSplit && currentSplit.category !== undefined) {
          currentSplits.push(currentSplit as QifSplit);
        }

        const splitParsed = parseCategoryOrTransfer(value);
        currentSplit = {
          category: truncate(splitParsed.category, FIELD_LIMITS.CATEGORY),
          tagNames: splitParsed.tagNames,
          memo: "",
          amount: 0,
          isTransfer: splitParsed.isTransfer,
          transferAccount: truncate(
            splitParsed.transferAccount,
            FIELD_LIMITS.CATEGORY,
          ),
        };

        if (splitParsed.isTransfer) {
          rec.transfers.add(
            truncate(splitParsed.transferAccount, FIELD_LIMITS.CATEGORY),
          );
        } else if (splitParsed.category) {
          rec.categories.add(
            truncate(splitParsed.category, FIELD_LIMITS.CATEGORY),
          );
        }
        break;
      }

      case "E":
        if (currentSplit) {
          currentSplit.memo = truncate(value, FIELD_LIMITS.MEMO);
        }
        break;

      case "$":
        if (currentSplit) {
          currentSplit.amount = rec.amountOf(value, true);
        }
        break;

      case "Y":
        currentTransaction.security = truncate(value, FIELD_LIMITS.SECURITY);
        if (value) {
          rec.securities.add(truncate(value, FIELD_LIMITS.SECURITY));
        }
        break;

      case "I":
        currentTransaction.price = rec.amountOf(value, true);
        break;

      case "Q":
        currentQRaw = value;
        currentTransaction.quantity = rec.quantityOf(value);
        break;

      case "O":
        currentTransaction.commission = rec.amountOf(value, true);
        break;

      case "^": {
        if (currentSplit && currentSplit.category !== undefined) {
          currentSplits.push(currentSplit as QifSplit);
        }

        // Re-interpret StkSplit Q now that we've seen the action (see parseQif
        // for the full rationale).
        if (
          currentQRaw !== null &&
          currentTransaction.action?.toLowerCase() === "stksplit"
        ) {
          currentTransaction.quantity = rec.quantityOf(currentQRaw, true);
        }

        rec.settleBad();

        settleMoneyActivityAccount(
          currentTransaction,
          currentMoneyAccount,
          rec.transfers,
          rec.categories,
        );

        if (!currentTransaction.date) {
          blockUnreadableDateRows.push(
            rec.unreadableDateRow(
              currentTransaction,
              blockRawDates[blockRawDates.length - 1],
            ),
          );
        } else {
          rec.keepNames(
            blockCategoriesSet,
            blockTransferAccountsSet,
            blockSecuritiesSet,
          );
          const isOB =
            currentTransaction.payee?.toLowerCase() === "opening balance" ||
            (currentTransaction.isTransfer &&
              currentTransaction.payee
                ?.toLowerCase()
                .includes("opening balance"));

          if (rec.bad !== null) {
            blockUnreadableAmountRows.push(
              rec.unreadableRow(currentTransaction),
            );
          } else if (isOB && blockOpeningBalance === null) {
            blockOpeningBalance = currentTransaction.amount || 0;
            blockOpeningBalanceDate = currentTransaction.date;
          } else {
            currentTransaction.splits = currentSplits;
            currentBlock.transactions.push(
              currentTransaction as QifTransaction,
            );
            blockTransactionRawDates.push(
              blockRawDates[blockRawDates.length - 1],
            );
          }
        }

        currentTransaction = null;
        currentQRaw = null;
        currentMoneyAccount = null;
        currentSplits = [];
        currentSplit = null;
        break;
      }
    }
  }

  // Finalize last block
  finalizeBlock();

  // An account the catalog defines but no transaction section names would
  // otherwise vanish from the import; it is kept as an empty block.
  const blockNames = new Set(accountBlocks.map((b) => b.accountName));
  for (const def of accountCatalog.values()) {
    if (blockNames.has(def.name)) continue;
    accountBlocks.push({
      accountName: def.name,
      accountType: def.type,
      description: def.description,
      creditLimit: def.creditLimit,
      transactions: [],
      categories: [],
      transferAccounts: [],
      securities: [],
      openingBalance: null,
      openingBalanceDate: null,
    });
  }

  // Detect date format from all raw dates collected
  const detectedDateFormat = dateFormat || detectDateFormat(rawDates);

  // If no explicit format was provided and we detected one, re-parse with it
  if (!dateFormat && rawDates.length > 0) {
    return parseQifFull(content, detectedDateFormat);
  }

  const sampleDates = [
    ...new Set(rawDates.filter((d) => parseQifDate(d, dateFormat) !== "")),
  ].slice(0, 3);

  return {
    categoryDefs,
    tagDefs,
    accountBlocks,
    detectedDateFormat: detectedDateFormat || "MM/DD/YYYY",
    sampleDates,
    isMultiAccount: accountBlocks.length > 1 || categoryDefs.length > 0,
  };
}

export function validateQifContent(content: string): {
  valid: boolean;
  error?: string;
} {
  if (!content || !content.trim()) {
    return { valid: false, error: "File is empty" };
  }

  // Check for QIF header
  if (!/!(?:Type:|Account)/i.test(content)) {
    // Some QIF files don't have headers, check for transaction markers
    if (!content.includes("^")) {
      return {
        valid: false,
        error: "Invalid QIF format: no transaction markers found",
      };
    }
  }

  return { valid: true };
}
