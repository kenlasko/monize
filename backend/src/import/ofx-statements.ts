/**
 * Splitting an OFX file into its statements, and reading whose account each one
 * is (docs/specs/ofx-statement-accounts.md).
 *
 * One file can hold several `STMTRS` (bank) and `CCSTMTRS` (card) aggregates,
 * one per account. Each is read on its own: a `FITID` is unique per account,
 * and so are the currency and the account the rows belong to.
 */

/** `investment` is the cash side of an `INVSTMTRS`: its trades are not read. */
export type OfxStatementKind = "bank" | "creditCard" | "investment";

/** Whose account a statement is, as the file says it. Never leaves the server. */
export interface OfxStatementSource {
  kind: OfxStatementKind;
  /** The bank's own name for itself (`FI`/`ORG`), when the file has one. */
  institution: string | null;
  /** `ACCTID` as written, or null when it is absent or only a placeholder. */
  accountNumber: string | null;
  /** `CURDEF` in upper case, or null when absent or not a currency code. */
  currencyCode: string | null;
  /**
   * What tells this account from every other, or null when the file does not
   * say: `accountNumber` is null, or it is partly hidden and no bank is named,
   * which two issuers' accounts can share. Never guessed from anything else.
   */
  identity: readonly string[] | null;
}

/** One statement of the file: its source, and the text its rows are in. */
export interface OfxStatementBlock {
  source: OfxStatementSource;
  /** From the statement's opening tag to its first row. */
  head: string;
  body: string;
}

export interface OfxStatementSplit {
  statements: OfxStatementBlock[];
  /** Investment statements with no cash row, so with nothing that is read. */
  investmentStatements: number;
}

const STATEMENT_TAG = /<(STMTRS|CCSTMTRS|INVSTMTRS)>/gi;
const KIND_BY_TAG: Readonly<Record<string, OfxStatementKind>> = {
  STMTRS: "bank",
  CCSTMTRS: "creditCard",
  INVSTMTRS: "investment",
};
const CURRENCY_CODE = /^[A-Z]{3}$/;
/** An account number that only hides one: zeros, `X`, `*` and separators. */
const PLACEHOLDER_NUMBER = /^[0X*.\s-]*$/i;
/** An account number with part of it hidden: a `*`, or a run of `X`. */
const MASKED_NUMBER = /\*|X{2,}/i;
const MAX_IDENTITY_PART_LENGTH = 255;
const MAX_INSTITUTION_LENGTH = 255;

/**
 * Extract a tag value from OFX SGML content.
 * OFX tags are like <TAGNAME>value (no closing tag for leaf values).
 */
export function getTagValue(content: string, tagName: string): string {
  const regex = new RegExp(`<${tagName}>([^<\\r\\n]*)`, "i");
  const match = content.match(regex);
  return match ? match[1].trim() : "";
}

/** One spelling for a value that two downloads may space or case differently. */
function identityPart(value: string): string {
  return value
    .replace(/\s+/g, "")
    .toUpperCase()
    .slice(0, MAX_IDENTITY_PART_LENGTH);
}

/** The bank the file is from, as its header says it. */
interface OfxBank {
  org: string;
  fid: string;
}

/** Read once per file: a statement's own reading never scans the header. */
function readBank(fileHeader: string): OfxBank {
  return {
    org: getTagValue(fileHeader, "ORG").replace(/[<>]/g, ""),
    fid: getTagValue(fileHeader, "FID"),
  };
}

/**
 * A bank account number as the screen shows it: `**** ` and its last four
 * characters, fewer of a short one, so that two accounts can be told apart
 * and at least half of the number stays hidden.
 */
export function maskAccountNumber(accountNumber: string | null): string | null {
  if (accountNumber === null) return null;
  const compact = accountNumber.replace(/\s+/g, "");
  const shown = Math.min(4, Math.floor(compact.length / 2));
  return shown === 0 ? "****" : `**** ${compact.slice(-shown)}`;
}

function readSource(
  kind: OfxStatementKind,
  head: string,
  { org, fid }: OfxBank,
): OfxStatementSource {
  const currency = getTagValue(head, "CURDEF").toUpperCase();
  const currencyCode = CURRENCY_CODE.test(currency) ? currency : null;
  const written = getTagValue(head, "ACCTID");
  const accountNumber = PLACEHOLDER_NUMBER.test(written) ? null : written;
  const bankId = getTagValue(
    head,
    kind === "investment" ? "BROKERID" : "BANKID",
  );

  // A card statement carries no bank number, and two issuers may mask a card
  // down to the same last digits, so the bank is told by its own id (or name)
  // when no `BANKID` does it. With none of them, a masked number is ambiguous.
  const bank = bankId || fid || org;
  const ambiguous = bank === "" && MASKED_NUMBER.test(written);

  return {
    kind,
    institution: org ? org.slice(0, MAX_INSTITUTION_LENGTH) : null,
    accountNumber,
    currencyCode,
    identity:
      accountNumber === null || ambiguous
        ? null
        : [
            kind,
            bank,
            getTagValue(head, "BRANCHID"),
            accountNumber,
            // Some credit unions give one member number to a chequing and a
            // savings account, and some banks one number to every currency.
            getTagValue(head, "ACCTTYPE"),
            currencyCode ?? "",
          ].map(identityPart),
  };
}

/** The text before the first row: everything the statement says about itself. */
function headOf(text: string): string {
  const firstRow = text.search(/<STMTTRN>/i);
  return firstRow === -1 ? text : text.slice(0, firstRow);
}

/**
 * The statements of an OFX file, in file order.
 *
 * A statement runs from its opening tag to the next statement's, whatever its
 * closing tag does, so a missing or misplaced closing tag never puts one
 * account's rows in another's statement and never drops a row. Rows before the
 * first opening tag belong to the first statement. A file with no statement tag
 * at all is one statement. An investment statement is one when it holds cash
 * rows (`INVBANKTRAN`), which import like a bank's; its trades are not read.
 */
export function splitOfxStatements(content: string): OfxStatementSplit {
  const starts = [...content.matchAll(STATEMENT_TAG)].map((match) => ({
    at: match.index,
    tag: match[1].toUpperCase(),
  }));
  const fileBank = readBank(content.slice(0, starts[0]?.at ?? content.length));

  const statements: OfxStatementBlock[] = [];
  let investmentStatements = 0;
  for (const [position, { at, tag }] of starts.entries()) {
    const end = starts[position + 1]?.at ?? content.length;
    const text = content.slice(at, end);
    if (tag === "INVSTMTRS" && !/<STMTTRN>/i.test(text)) {
      investmentStatements++;
      continue;
    }
    const head = headOf(text);
    statements.push({
      source: readSource(KIND_BY_TAG[tag], head, fileBank),
      head,
      body: position === 0 ? content.slice(0, end) : text,
    });
  }
  if (statements.length > 0) return { statements, investmentStatements };

  const head = headOf(content);
  const kind = /<CREDITCARDMSGSRSV1>/i.test(content) ? "creditCard" : "bank";
  return {
    statements: [
      {
        source: readSource(kind, head, readBank(head)),
        head,
        // With only investment statements there is no row to read.
        body: investmentStatements > 0 ? "" : content,
      },
    ],
    investmentStatements,
  };
}
