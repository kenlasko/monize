import {
  CsvColumnMappingConfig,
  ImportDuplicateDecision,
  ImportDuplicateRow,
  ImportScheduledBlocked,
  ImportScheduledMatch,
  ImportScheduledPost,
  ImportSkippedRow,
  ParsedQifResponse,
} from '@/lib/import';
import type { OfxStatementSource } from './ofx-statement-review';
export { formatAccountType, isInvestmentBrokerageAccount } from '@/lib/account-utils';

/**
 * `mny` is a binary Microsoft Money database, not text: it is uploaded as
 * multipart and never read with `File.text()`, and it skips the mapping steps
 * entirely because the file already carries exact accounts, categories and
 * transfer links. `kmy` is a KMyMoney file (gzip XML, or plain XML): also
 * uploaded as multipart, also skipping the mapping steps.
 */
export type ImportFileType = 'qif' | 'ofx' | 'csv' | 'mny' | 'kmy';
export type ImportStep = 'upload' | 'csvColumnMapping' | 'selectAccount' | 'mapCategories' | 'mapSecurities' | 'mapAccounts' | 'review' | 'duplicates' | 'multiAccountReview' | 'qifImporting' | 'mnyReview' | 'mnyImporting' | 'complete';
export type MatchConfidence = 'exact' | 'partial' | 'type' | 'none';

export interface ImportFileData {
  fileName: string;
  fileContent: string;
  fileType: ImportFileType;
  parsedData: ParsedQifResponse;
  selectedAccountId: string;
  matchConfidence: MatchConfidence;
  /** CSV only: this file's own column mapping, set when its headers differ from the first file's. */
  columnMapping?: CsvColumnMappingConfig;
  /** OFX only: the one statement of the file this entry imports. */
  ofx?: OfxStatementSource;
}

/**
 * What the duplicates step lists before the import runs, per file: the possible
 * duplicates (docs/specs/import-duplicate-review.md section 5) and the rows that
 * look like a scheduled transaction still due
 * (docs/specs/import-scheduled-match.md). Only files with at least one are here.
 */
export interface ImportDuplicateReviewFile {
  /** The file's index in `importFiles`. */
  fileIndex: number;
  fileName: string;
  accountName: string;
  /** The accounts the other files of this import go to. */
  otherAccountIds: string[];
  currencyCode: string;
  rows: ImportDuplicateRow[];
  scheduledMatches: ImportScheduledMatch[];
  scheduledBlocked: ImportScheduledBlocked[];
}

/** What the person decided in the duplicates step about one file. */
export interface ImportFileDecisions {
  duplicateDecisions: ImportDuplicateDecision[];
  scheduledPosts: ImportScheduledPost[];
}

export interface BulkImportResult {
  totalImported: number;
  totalSkipped: number;
  totalErrors: number;
  categoriesCreated: number;
  accountsCreated: number;
  payeesCreated: number;
  securitiesCreated: number;
  /** Rows and split lines left without a Transfer category, every file's. */
  categoriesNotFitting?: number;
  /** Distributions left without the non-Income category they mapped to, every file's. */
  incomeCategoriesNotFitting?: number;
  /** Categories left on a neutral tax line, every file's. */
  neutralTaxLines?: number;
  /** Stock option events recorded although the file gave them an amount, every file's. */
  optionEventsWithAmount?: number;
  /** Scheduled transactions posted in the place of a row, every file's. */
  scheduledPosted?: number;
  fileResults: Array<{
    fileName: string;
    accountName: string;
    imported: number;
    skipped: number;
    skippedRows?: ImportSkippedRow[];
    errors: number;
    errorMessages: string[];
    warnings?: string[];
    mergedTransfersDeleted?: number;
    categoriesNotFitting?: number;
    incomeCategoriesNotFitting?: number;
    neutralTaxLines?: number;
    optionEventsWithAmount?: number;
    /** Scheduled transactions posted in the place of the file's rows. */
    scheduledPosted?: number;
    loanAccountsNeedingSetup?: Array<{
      accountId: string;
      accountName: string;
      accountType: string;
      currencyCode?: string;
    }>;
  }>;
  loanAccountsNeedingSetup?: Array<{
    accountId: string;
    accountName: string;
    accountType: string;
    currencyCode?: string;
  }>;
}

export function suggestAccountType(name: string): string {
  const n = name.toLowerCase();
  if (/line\s*of\s*credit|\bloc\b/.test(n)) return 'LINE_OF_CREDIT';
  if (/visa|mastercard|amex|credit\s*card|credit/.test(n)) return 'CREDIT_CARD';
  if (/savings?/.test(n)) return 'SAVINGS';
  if (/mortgage/.test(n)) return 'MORTGAGE';
  if (/loan/.test(n)) return 'LOAN';
  if (/invest|brokerage|rrsp|tfsa|401k|ira/.test(n)) return 'INVESTMENT';
  if (/\bcash\b/.test(n)) return 'CASH';
  if (/\basset\b/.test(n)) return 'ASSET';
  return 'CHEQUING';
}

export const formatCategoryPath = (path: string): string => {
  return path.replace(/:/g, ': ').replace(/:  /g, ': ');
};

export const ACCOUNT_TYPE_OPTIONS = [
  { value: 'CHEQUING', label: 'Chequing' },
  { value: 'SAVINGS', label: 'Savings' },
  { value: 'CREDIT_CARD', label: 'Credit Card' },
  { value: 'INVESTMENT', label: 'Investment' },
  { value: 'LOAN', label: 'Loan' },
  { value: 'LINE_OF_CREDIT', label: 'Line of Credit' },
  { value: 'MORTGAGE', label: 'Mortgage' },
  { value: 'CASH', label: 'Cash' },
  { value: 'ASSET', label: 'Asset' },
  { value: 'CRYPTO', label: 'Crypto Wallet' },
  { value: 'OTHER', label: 'Other' },
];

export const SECURITY_TYPE_OPTIONS = [
  { value: 'STOCK', label: 'Stock' },
  { value: 'ETF', label: 'ETF' },
  { value: 'MUTUAL_FUND', label: 'Mutual Fund' },
  { value: 'BOND', label: 'Bond' },
  { value: 'OPTION', label: 'Option' },
  { value: 'EMPLOYEE_OPTION', label: 'Employee stock option' },
  { value: 'GIC', label: 'GIC' },
  { value: 'CRYPTO', label: 'Cryptocurrency' },
  { value: 'CASH', label: 'Cash/Money Market' },
  { value: 'OTHER', label: 'Other' },
];

/**
 * Map stock exchanges to their primary currency.
 * Mirrors the backend IMPORT_CURRENCY_BY_EXCHANGE, derived from each
 * exchange-table row's code and import codes, so the frontend can show
 * the derived currency before submission.
 */
export const EXCHANGE_CURRENCY_MAP: Record<string, string> = {
  NYSE: 'USD',
  NASDAQ: 'USD',
  AMEX: 'USD',
  NYSEARCA: 'USD',
  ARCA: 'USD',
  BATS: 'USD',
  TSX: 'CAD',
  'TSX-V': 'CAD',
  TSXV: 'CAD',
  NEO: 'CAD',
  BVMF: 'BRL',
  BMV: 'MXN',
  BUE: 'ARS',
  BCBA: 'ARS',
  SGO: 'CLP',
  CSE: 'CAD',
  LSE: 'GBP',
  LON: 'GBP',
  XETRA: 'EUR',
  FRA: 'EUR',
  FRANKFURT: 'EUR',
  EPA: 'EUR',
  PARIS: 'EUR',
  AMS: 'EUR',
  MIL: 'EUR',
  STO: 'SEK',
  SIX: 'CHF',
  SWX: 'CHF',
  VTX: 'CHF',
  EBS: 'CHF',
  BME: 'EUR',
  BRU: 'EUR',
  EBR: 'EUR',
  LIS: 'EUR',
  ELI: 'EUR',
  DUB: 'EUR',
  OSL: 'NOK',
  CPH: 'DKK',
  HEL: 'EUR',
  VIE: 'EUR',
  WSE: 'PLN',
  IST: 'TRY',
  ATH: 'EUR',
  PRA: 'CZK',
  BUD: 'HUF',
  TYO: 'JPY',
  TOKYO: 'JPY',
  HKG: 'HKD',
  HKEX: 'HKD',
  SHA: 'CNY',
  SHE: 'CNY',
  ASX: 'AUD',
  KRX: 'KRW',
  TAI: 'TWD',
  SGX: 'SGD',
  BSE: 'INR',
  NSE: 'INR',
  NZX: 'NZD',
  NZE: 'NZD',
  IDX: 'IDR',
  KLS: 'MYR',
  SET: 'THB',
  BKK: 'THB',
  KOSDAQ: 'KRW',
  TWO: 'TWD',
  HOSE: 'VND',
  JSE: 'ZAR',
  JNB: 'ZAR',
  TASE: 'ILS',
  TADAWUL: 'SAR',
  QSE: 'QAR',
  DFM: 'AED',
  CAI: 'EGP',
};

/** Derive currency from an exchange code, or return null if unknown. */
export function getCurrencyFromExchange(exchange: string | undefined | null): string | null {
  if (!exchange) return null;
  const normalized = exchange.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return EXCHANGE_CURRENCY_MAP[normalized] || null;
}
