/**
 * OFX (Open Financial Exchange) Parser
 *
 * OFX files use an SGML-based format (not proper XML).
 * This parser handles bank and credit card statements (BANKMSGSRSV1, CREDITCARDMSGSRSV1).
 * Trades in investment statements (INVSTMTMSGSRSV1) are not supported.
 *
 * OFX Format Reference:
 * - Headers appear before the <OFX> tag as key:value pairs
 * - SGML tags may or may not have closing tags
 * - STMTTRN elements contain individual transactions
 * - DTPOSTED = date (YYYYMMDD or YYYYMMDDHHMMSS[.XXX:TZ])
 * - TRNAMT = amount (signed decimal; a period or a comma separates the decimals)
 * - NAME = payee name
 * - MEMO = memo/description
 * - FITID = financial institution transaction ID
 * - CHECKNUM = check number
 * - TRNTYPE = transaction type (DEBIT, CREDIT, CHECK, DEP, ATM, POS, XFER, etc.)
 */

import { isCalendarDate } from "../common/validators/is-calendar-date.validator";
import type { QifTransaction, QifParseResult } from "./qif-parser";
import { isPlainAmount } from "./amount-separators.util";
import type {
  CsvUnreadableAmountRow,
  CsvUnreadableDateRow,
} from "./csv-parser";
import { MONEY_SCALE, roundMoney } from "../common/round.util";
import {
  getTagValue,
  splitOfxStatements,
  type OfxStatementBlock,
  type OfxStatementSource,
} from "./ofx-statements";

// Strip HTML angle brackets to prevent stored XSS.
function stripHtml(value: string): string {
  return value.replace(/[<>]/g, "");
}

// Truncate a string to a maximum length.
function truncate(value: string, maxLength: number): string {
  const sanitized = stripHtml(value);
  return sanitized.length > maxLength
    ? sanitized.substring(0, maxLength)
    : sanitized;
}

/**
 * Parse an OFX date string into YYYY-MM-DD format.
 * Supports: YYYYMMDD, YYYYMMDDHHMMSS, YYYYMMDDHHMMSS.XXX[TZ]
 */
function parseOfxDate(dateStr: string): string {
  if (!dateStr) return "";
  // Cap the input length before running regexes so the total work is linear
  // in a bounded constant. Even if a regex had polynomial worst-case, it
  // cannot exhibit a DoS on inputs this small (CWE-1333).
  if (dateStr.length > 64) {
    dateStr = dateStr.slice(0, 64);
  }
  // Strip timezone info and fractional seconds. Use [^[\]]* (neither '['
  // nor ']') so the inner match is anchored unambiguously between a single
  // pair of brackets. Inside a character class, '[' does not require
  // escaping, only ']' does.
  const cleaned = dateStr
    .replace(/\[[^[\]]*\]/, "")
    .replace(/\..*/, "")
    .trim();
  if (cleaned.length < 8) return "";

  const year = cleaned.substring(0, 4);
  const month = cleaned.substring(4, 6);
  const day = cleaned.substring(6, 8);

  const date = `${year}-${month}-${day}`;
  return Number(year) >= 1 && isCalendarDate(date) ? date : "";
}

/**
 * Map OFX account type to the internal account type string.
 */
function mapAccountType(acctType: string): string {
  switch (acctType.toUpperCase()) {
    case "CHECKING":
      return "CHEQUING";
    case "SAVINGS":
      return "SAVINGS";
    case "CREDITLINE":
      return "LINE_OF_CREDIT";
    case "MONEYMRKT":
      return "SAVINGS";
    default:
      return "CHEQUING";
  }
}

/**
 * Extract all occurrences of a block between open and close tags.
 */
function extractBlocks(
  content: string,
  openTag: string,
  closeTag: string,
): string[] {
  const blocks: string[] = [];
  const openTagUpper = openTag.toUpperCase();
  const closeTagUpper = closeTag.toUpperCase();
  const upper = content.toUpperCase();

  let searchFrom = 0;
  while (true) {
    const start = upper.indexOf(openTagUpper, searchFrom);
    if (start === -1) break;

    const contentStart = start + openTagUpper.length;
    const end = upper.indexOf(closeTagUpper, contentStart);
    if (end === -1) {
      // No close tag -- take until end of content
      blocks.push(content.substring(contentStart));
      break;
    }

    blocks.push(content.substring(contentStart, end));
    searchFrom = end + closeTagUpper.length;
  }

  return blocks;
}

/**
 * The rows with the `FITID` dropped from every row whose `FITID` another row of
 * the same statement also carries. The specification makes a `FITID` unique per
 * account, but some banks give several rows the same one, and keying on it
 * would skip every row after the first as already imported. Such rows import
 * without a key, as every OFX row did before the import read it.
 */
function dropRepeatedFitIds(
  transactions: readonly QifTransaction[],
): QifTransaction[] {
  const seen = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.fitId) seen.set(tx.fitId, (seen.get(tx.fitId) ?? 0) + 1);
  }
  return transactions.map((tx) => {
    if (!tx.fitId || (seen.get(tx.fitId) ?? 0) <= 1) return tx;
    const { fitId: _repeated, ...withoutFitId } = tx;
    return withoutFitId;
  });
}

/**
 * Validate that content looks like an OFX file.
 */
export function validateOfxContent(content: string): {
  valid: boolean;
  error?: string;
} {
  if (!content || content.trim().length === 0) {
    return { valid: false, error: "File is empty" };
  }

  const upper = content.toUpperCase();

  // Must contain an OFX tag
  if (!upper.includes("<OFX>") && !upper.includes("<OFX ")) {
    return { valid: false, error: "Not a valid OFX file: missing <OFX> tag" };
  }

  // Must contain at least one statement response
  const hasBank = upper.includes("<BANKMSGSRSV1>");
  const hasCreditCard = upper.includes("<CREDITCARDMSGSRSV1>");

  if (!hasBank && !hasCreditCard) {
    return {
      valid: false,
      error:
        "Not a supported OFX file: no bank or credit card statement found. Investment OFX files are not supported.",
    };
  }

  return { valid: true };
}

/** One statement of an OFX file, read as an import of its own. */
export interface OfxStatement {
  source: OfxStatementSource;
  result: QifParseResult;
}

export interface OfxFile {
  statements: OfxStatement[];
  /** Investment statements with no cash row, which are left out. */
  investmentStatements: number;
}

/**
 * Parse an OFX file, one result per statement in file order.
 *
 * Amounts are read at the storage scale (`MONEY_SCALE`, eight places), never at
 * the destination account's precision: the import processor refuses an amount
 * with more places than the account's currency carries (INV-MONEY-001), exactly
 * as it does for QIF and CSV, so a figure is never silently rounded here.
 *
 * `rowNumber` counts the transactions of the whole file, so a row that could
 * not be read is found in it whichever statement it is in.
 */
export function parseOfxStatements(content: string): OfxFile {
  const { statements, investmentStatements } = splitOfxStatements(content);
  const parsed: OfxStatement[] = [];
  let rowsBefore = 0;
  for (const block of statements) {
    const txBlocks = extractBlocks(block.body, "<STMTTRN>", "</STMTTRN>");
    parsed.push({
      source: block.source,
      result: parseStatement(block, txBlocks, rowsBefore),
    });
    rowsBefore += txBlocks.length;
  }
  return { statements: parsed, investmentStatements };
}

/** What every statement of the file holds together: a summary, never imported. */
export function summarizeOfxFile(file: OfxFile): QifParseResult {
  const results = file.statements.map((statement) => statement.result);
  const [first] = results;
  if (results.length === 1) return first;
  const unreadableDateRows = results.flatMap((r) => r.unreadableDateRows ?? []);
  const unreadableAmountRows = results.flatMap(
    (r) => r.unreadableAmountRows ?? [],
  );
  const {
    unreadableDateRows: _dates,
    unreadableAmountRows: _amounts,
    ...rest
  } = first;
  return {
    ...rest,
    transactions: results.flatMap((r) => r.transactions),
    transferAccounts: [...new Set(results.flatMap((r) => r.transferAccounts))],
    sampleDates: results.flatMap((r) => r.sampleDates).slice(0, 3),
    ...(unreadableDateRows.length > 0 ? { unreadableDateRows } : {}),
    ...(unreadableAmountRows.length > 0 ? { unreadableAmountRows } : {}),
  };
}

function parseStatement(
  { source, head }: OfxStatementBlock,
  txBlocks: readonly string[],
  rowsBefore: number,
): QifParseResult {
  const transactions: QifTransaction[] = [];
  const transferAccountNames = new Set<string>();
  const sampleDates: string[] = [];
  const unreadableAmountRows: CsvUnreadableAmountRow[] = [];
  const unreadableDateRows: CsvUnreadableDateRow[] = [];

  // The statement's own account type; a row may name its counterpart's.
  const acctTypeValue = getTagValue(head, "ACCTTYPE");
  const accountType = acctTypeValue
    ? mapAccountType(acctTypeValue)
    : source.kind === "creditCard"
      ? "CREDIT_CARD"
      : "CHEQUING";

  for (const [blockIndex, block] of txBlocks.entries()) {
    const dateStr = getTagValue(block, "DTPOSTED");
    const date = parseOfxDate(dateStr);

    // The OFX specification lets an amount use a comma as its decimal
    // separator and allows no digit grouping, so "-18,36" is -18.36; a bare
    // parseFloat stopped at the comma and imported -18.
    const amountStr = getTagValue(block, "TRNAMT");
    const amountText = amountStr.replace(",", ".");
    const amount = isPlainAmount(amountText) ? parseFloat(amountText) : NaN;
    if (!date) {
      // Never dropped silently, never given a date the file does not hold.
      unreadableDateRows.push({
        rowNumber: rowsBefore + blockIndex + 1,
        rawDate: truncate(dateStr, 50),
        amount: isNaN(amount) ? 0 : roundMoney(amount, MONEY_SCALE),
        ...(isNaN(amount) ? { rawAmount: truncate(amountStr, 50) } : {}),
        payee: truncate(
          getTagValue(block, "NAME") || getTagValue(block, "MEMO"),
          255,
        ),
        ...(getTagValue(block, "TRNTYPE").toUpperCase() === "XFER"
          ? { isTransfer: true }
          : {}),
      });
      continue;
    }
    if (sampleDates.length < 3) {
      sampleDates.push(dateStr.substring(0, 8));
    }
    if (isNaN(amount)) {
      // Never dropped silently: the preview counts it and the import lists it.
      unreadableAmountRows.push({
        rowNumber: rowsBefore + blockIndex + 1,
        rawAmount: truncate(amountStr, 50),
        date,
        payee: truncate(
          getTagValue(block, "NAME") || getTagValue(block, "MEMO"),
          255,
        ),
        ...(getTagValue(block, "TRNTYPE").toUpperCase() === "XFER"
          ? { isTransfer: true }
          : {}),
      });
      continue;
    }

    const trnType = getTagValue(block, "TRNTYPE").toUpperCase();
    const name = getTagValue(block, "NAME");
    const memo = getTagValue(block, "MEMO");
    const checkNum = getTagValue(block, "CHECKNUM");
    const fitId = getTagValue(block, "FITID");

    // Determine cleared status based on transaction type
    const isCleared = true; // OFX transactions are typically already posted
    const isTransfer = trnType === "XFER";

    // For transfers, use the payee name as the transfer account name
    let transferAccount = "";
    if (isTransfer && name) {
      transferAccount = truncate(name, 255);
      transferAccountNames.add(transferAccount);
    }

    const payee = truncate(name || memo || "", 255);
    const memoText = truncate(name && memo && name !== memo ? memo : "", 5000);

    const tx: QifTransaction = {
      date,
      amount: roundMoney(amount, MONEY_SCALE),
      payee,
      memo: memoText,
      number: truncate(checkNum, 100),
      ...(fitId ? { fitId } : {}),
      cleared: isCleared,
      reconciled: false,
      category: "",
      isTransfer,
      transferAccount,
      splits: [],
      // Investment fields (not used for bank/credit card)
      security: "",
      action: "",
      price: 0,
      quantity: 0,
      commission: 0,
      tagNames: [],
    };

    transactions.push(tx);
  }

  return {
    accountType,
    accountName: "",
    transactions: dropRepeatedFitIds(transactions),
    categories: [],
    transferAccounts: Array.from(transferAccountNames),
    securities: [],
    detectedDateFormat: "YYYY-MM-DD",
    sampleDates,
    openingBalance: null,
    openingBalanceDate: null,
    ...(unreadableDateRows.length > 0 ? { unreadableDateRows } : {}),
    ...(unreadableAmountRows.length > 0 ? { unreadableAmountRows } : {}),
  };
}
