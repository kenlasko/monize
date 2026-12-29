/**
 * Which account an OFX statement goes to, and what the person has to answer
 * before it does (docs/specs/ofx-statement-accounts.md section 6). Pure: the
 * wizard holds the state, and the server checks the same things again.
 */
import type { Account } from '@/types/account';
import type { ParsedOfxResponse, RememberedImportSource } from '@/lib/import';
import { isInvestmentBrokerageAccount } from '@/lib/account-utils';
import type { ImportFileData } from './import-utils';

/** Whose account a statement is, and what the person said about it. */
export interface OfxStatementSource {
  statementIndex: number;
  institution: string | null;
  accountMasked: string | null;
  /** Null when the file does not identify the bank account. */
  sourceKey: string | null;
  currencyCode: string | null;
  /** Remember the chosen account once the import succeeds. */
  rememberAccount: boolean;
  /** Both answer for the account chosen now; choosing another clears them. */
  confirmedCurrency: boolean;
  confirmedShared: boolean;
}

/** Statements of the files that are not imported, and are said to be. */
export interface OfxLeftOut {
  empty: number;
  investment: number;
}

/** Why a remembered account is not offered. */
export type RememberedRefusal = 'closed' | 'unavailable' | 'currency';

export interface OfxDestination {
  /** What this bank account's statements were remembered to go to. */
  remembered: RememberedImportSource | null;
  rememberedRefusal: RememberedRefusal | null;
  /** The chosen account is not the remembered one. */
  differsFromRemembered: boolean;
  /** The statement's currency is not the chosen account's. */
  currencyMismatch: { statement: string; account: string } | null;
  /** Another bank account goes to the chosen account too. */
  shared:
    | { by: 'remembered'; accountMasked: string }
    | { by: 'import'; fileName: string }
    | null;
}

/** The statements of one parsed file that hold something to import. */
export function ofxStatementsToImport(parsed: ParsedOfxResponse): {
  statements: ParsedOfxResponse['statements'];
  leftOut: OfxLeftOut;
} {
  const held = parsed.statements.filter(
    (s) =>
      s.transactionCount > 0 ||
      (s.unreadableDates?.count ?? 0) > 0 ||
      (s.unreadableAmounts?.count ?? 0) > 0,
  );
  // A file with nothing in it still shows its (first) empty statement.
  const statements = held.length > 0 ? held : parsed.statements.slice(0, 1);
  return {
    statements,
    leftOut: {
      empty: parsed.statements.length - statements.length,
      investment: parsed.investmentStatements,
    },
  };
}

function rememberedFor(
  source: OfxStatementSource,
  remembered: readonly RememberedImportSource[],
): RememberedImportSource | null {
  if (source.sourceKey === null) return null;
  return remembered.find((r) => r.sourceKey === source.sourceKey) ?? null;
}

/** Null when the remembered account can take the statement as it is now. */
function rememberedRefusal(
  source: OfxStatementSource,
  entry: RememberedImportSource,
  accounts: readonly Account[],
): RememberedRefusal | null {
  if (entry.status !== 'ok') return entry.status;
  const account = accounts.find((a) => a.id === entry.accountId);
  if (!account || isInvestmentBrokerageAccount(account)) return 'unavailable';
  return source.currencyCode !== null && source.currencyCode !== account.currencyCode
    ? 'currency'
    : null;
}

/** The account to preselect: the remembered one while it is good, else none. */
export function rememberedAccountId(
  source: OfxStatementSource,
  remembered: readonly RememberedImportSource[],
  accounts: readonly Account[],
): string {
  const entry = rememberedFor(source, remembered);
  return entry && rememberedRefusal(source, entry, accounts) === null ? entry.accountId : '';
}

/**
 * Whether two statements are of different bank accounts. One the file does not
 * identify is only known to differ from the others of its own file: two
 * downloads of one account can both leave it out.
 */
function areDifferentAccounts(a: ImportFileData, b: ImportFileData): boolean {
  const [first, second] = [a.ofx?.sourceKey ?? null, b.ofx?.sourceKey ?? null];
  if (first !== null && second !== null) return first !== second;
  return a.fileContent === b.fileContent;
}

/** What is known, and what is to be asked, about one statement's account. */
export function ofxDestination(
  files: readonly ImportFileData[],
  index: number,
  remembered: readonly RememberedImportSource[],
  accounts: readonly Account[],
): OfxDestination | null {
  const file = files[index];
  const source = file?.ofx;
  if (!source) return null;
  const entry = rememberedFor(source, remembered);
  const chosen = file.selectedAccountId;
  const account = accounts.find((a) => a.id === chosen);
  const known = {
    remembered: entry,
    rememberedRefusal: entry && rememberedRefusal(source, entry, accounts),
  };
  if (!account) {
    return { ...known, differsFromRemembered: false, currencyMismatch: null, shared: null };
  }

  // Asked once per pair: of the later statement, or of the earlier one when the
  // later is already remembered to go there and so is never asked itself.
  let shared: OfxDestination['shared'] = null;
  if (entry?.accountId !== chosen) {
    const other =
      source.sourceKey === null ? undefined : remembered.find((r) => r.accountId === chosen);
    const peer = files.find(
      (f, i) =>
        i !== index &&
        f.selectedAccountId === chosen &&
        areDifferentAccounts(f, file) &&
        (i < index || (f.ofx && rememberedFor(f.ofx, remembered)?.accountId === chosen)),
    );
    if (other) shared = { by: 'remembered', accountMasked: other.accountMasked };
    else if (peer) shared = { by: 'import', fileName: peer.fileName };
  }

  return {
    ...known,
    differsFromRemembered: entry !== null && entry.accountId !== chosen,
    currencyMismatch:
      source.currencyCode !== null && source.currencyCode !== account.currencyCode
        ? { statement: source.currencyCode, account: account.currencyCode }
        : null,
    shared,
  };
}

/** Whether a question about the chosen account is still open. */
export function hasOpenQuestion(
  source: OfxStatementSource,
  destination: OfxDestination,
): boolean {
  return (
    (destination.currencyMismatch !== null && !source.confirmedCurrency) ||
    (destination.shared !== null && !source.confirmedShared)
  );
}

/** Whether every OFX statement has an account and no question left open. */
export function ofxDestinationsSettled(
  files: readonly ImportFileData[],
  remembered: readonly RememberedImportSource[],
  accounts: readonly Account[],
): boolean {
  return files.every((file, index) => {
    const destination = ofxDestination(files, index, remembered, accounts);
    return (
      !file.ofx ||
      !destination ||
      (file.selectedAccountId !== '' && !hasOpenQuestion(file.ofx, destination))
    );
  });
}

/** What the import request says about the statement, beside its account. */
export function ofxRequestFields(source: OfxStatementSource) {
  return {
    statementIndex: source.statementIndex,
    ...(source.rememberAccount && source.sourceKey !== null ? { rememberAccount: true } : {}),
    ...(source.confirmedCurrency ? { confirmCurrencyMismatch: true } : {}),
    ...(source.confirmedShared ? { confirmSharedAccount: true } : {}),
  };
}

/** A name for an account created for this statement, from the bank's own words. */
export function suggestedAccountName(file: ImportFileData): string {
  const fromBank = [file.ofx?.institution, file.ofx?.accountMasked?.replace(/^\*+\s*/, '')]
    .filter(Boolean)
    .join(' ');
  return file.ofx?.institution ? fromBank : file.fileName.replace(/\.[^/.]+$/, '').trim();
}
