import { describe, expect, it } from 'vitest';
import type { Account } from '@/types/account';
import type { ParsedOfxResponse, RememberedImportSource } from '@/lib/import';
import type { ImportFileData } from './import-utils';
import {
  hasOpenQuestion,
  ofxDestination,
  ofxDestinationsSettled,
  ofxRequestFields,
  ofxStatementsToImport,
  rememberedAccountId,
  suggestedAccountName,
  type OfxStatementSource,
} from './ofx-statement-review';

const source = (overrides: Partial<OfxStatementSource> = {}): OfxStatementSource => ({
  statementIndex: 0,
  institution: 'First Bank',
  accountMasked: '**** 1111',
  sourceKey: 'key-1',
  currencyCode: 'CAD',
  rememberAccount: true,
  confirmedCurrency: false,
  confirmedShared: false,
  ...overrides,
});
const file = (
  selectedAccountId: string,
  ofx: Partial<OfxStatementSource> = {},
  overrides: Partial<ImportFileData> = {},
): ImportFileData => ({
  fileName: 'bank.qfx',
  fileContent: 'OFX',
  fileType: 'ofx',
  parsedData: {} as ImportFileData['parsedData'],
  selectedAccountId,
  matchConfidence: 'exact',
  ofx: source(ofx),
  ...overrides,
});
const accounts = [
  { id: 'cad', name: 'Chequing', currencyCode: 'CAD' },
  { id: 'usd', name: 'US Savings', currencyCode: 'USD' },
  { id: 'brk', name: 'Brokerage', currencyCode: 'CAD', accountSubType: 'INVESTMENT_BROKERAGE' },
] as unknown as Account[];
const remembered = (overrides: Partial<RememberedImportSource> = {}): RememberedImportSource => ({
  id: 's1',
  sourceKey: 'key-1',
  accountMasked: '**** 1111',
  accountId: 'cad',
  accountName: 'Chequing',
  status: 'ok',
  ...overrides,
});

describe('rememberedAccountId', () => {
  it('offers the remembered account only while it can take the statement', () => {
    expect(rememberedAccountId(source(), [remembered()], accounts)).toBe('cad');
    expect(rememberedAccountId(source(), [], accounts)).toBe('');
    expect(rememberedAccountId(source(), [remembered({ status: 'closed' })], accounts)).toBe('');
    expect(rememberedAccountId(source(), [remembered({ accountId: 'usd' })], accounts)).toBe('');
    expect(rememberedAccountId(source(), [remembered({ accountId: 'brk' })], accounts)).toBe('');
    expect(rememberedAccountId(source(), [remembered({ accountId: 'gone' })], accounts)).toBe('');
    expect(rememberedAccountId(source({ sourceKey: null }), [remembered()], accounts)).toBe('');
  });

  it('offers it to a statement whose currency the file leaves out', () => {
    expect(
      rememberedAccountId(source({ currencyCode: null }), [remembered({ accountId: 'usd' })], accounts),
    ).toBe('usd');
  });
});

describe('ofxDestination', () => {
  it('is null for a file that is not OFX', () => {
    expect(ofxDestination([{ ...file('cad'), ofx: undefined }], 0, [], accounts)).toBeNull();
  });

  it('asks of the later of two bank accounts sent to one account, once', () => {
    const files = [file('cad', {}, { fileName: 'one' }), file('cad', { sourceKey: 'key-2' })];
    expect(ofxDestination(files, 0, [], accounts)?.shared).toBeNull();
    expect(ofxDestination(files, 1, [], accounts)?.shared).toEqual({ by: 'import', fileName: 'one' });
  });

  it('does not ask of two downloads of one bank account', () => {
    const files = [file('cad'), file('cad', {}, { fileContent: 'NEXT MONTH' })];
    expect(ofxDestination(files, 1, [], accounts)?.shared).toBeNull();
  });

  it('knows unidentified statements to differ only within one file', () => {
    const unknown = { sourceKey: null, accountMasked: null };
    const sameFile = [file('cad', unknown), file('cad', unknown)];
    expect(ofxDestination(sameFile, 1, [], accounts)?.shared).not.toBeNull();
    const twoFiles = [file('cad', unknown), file('cad', unknown, { fileContent: 'NEXT MONTH' })];
    expect(ofxDestination(twoFiles, 1, [], accounts)?.shared).toBeNull();
  });

  it('asks of an unidentified statement when the later one is remembered there', () => {
    const files = [
      file('cad', { sourceKey: null, accountMasked: null }),
      file('cad', {}, { fileName: 'two' }),
    ];
    expect(ofxDestination(files, 0, [remembered()], accounts)?.shared).toEqual({ by: 'import', fileName: 'two' });
    expect(ofxDestination(files, 1, [remembered()], accounts)?.shared).toBeNull();
    expect(ofxDestinationsSettled(files, [remembered()], accounts)).toBe(false);
  });

  it('does not ask again of a bank account already remembered to share the account', () => {
    const both = [remembered(), remembered({ id: 's2', sourceKey: 'key-2', accountMasked: '**** 2222' })];
    const files = [file('cad'), file('cad', { sourceKey: 'key-2' })];
    expect(ofxDestinationsSettled(files, both, accounts)).toBe(true);
    // One that is not remembered there is asked about.
    expect(ofxDestination([file('cad', { sourceKey: 'key-3' })], 0, both, accounts)?.shared).toEqual({
      by: 'remembered',
      accountMasked: '**** 1111',
    });
  });
});

describe('ofxDestinationsSettled', () => {
  it('needs an account and an answer to each question', () => {
    expect(ofxDestinationsSettled([file('')], [], accounts)).toBe(false);
    expect(ofxDestinationsSettled([file('usd')], [], accounts)).toBe(false);
    expect(ofxDestinationsSettled([file('usd', { confirmedShared: true })], [], accounts)).toBe(false);
    expect(ofxDestinationsSettled([file('usd', { confirmedCurrency: true })], [], accounts)).toBe(true);
    expect(ofxDestinationsSettled([file('cad')], [], accounts)).toBe(true);
    expect(ofxDestinationsSettled([{ ...file(''), ofx: undefined }], [], accounts)).toBe(true);
  });

  it('has no open question about a chosen account in the same currency', () => {
    const files = [file('cad')];
    expect(hasOpenQuestion(source(), ofxDestination(files, 0, [], accounts)!)).toBe(false);
  });
});

describe('ofxStatementsToImport', () => {
  const statement = (statementIndex: number, transactionCount: number, extra = {}) => ({
    statementIndex,
    transactionCount,
    ...extra,
  });
  const parsed = (statements: unknown[], investmentStatements = 0) =>
    ({ statements, investmentStatements }) as ParsedOfxResponse;

  it('leaves out empty statements but keeps one whose rows cannot be read', () => {
    const { statements, leftOut } = ofxStatementsToImport(
      parsed([statement(0, 0), statement(1, 2), statement(2, 0, { unreadableDates: { count: 1 } })], 1),
    );
    expect(statements.map((s) => s.statementIndex)).toEqual([1, 2]);
    expect(leftOut).toEqual({ empty: 1, investment: 1 });
  });

  it('keeps one statement of a file with nothing in it', () => {
    const { statements, leftOut } = ofxStatementsToImport(parsed([statement(0, 0), statement(1, 0)]));
    expect(statements).toHaveLength(1);
    expect(leftOut.empty).toBe(1);
  });
});

it('sends only what was said, and remembers nothing it cannot identify', () => {
  expect(ofxRequestFields(source())).toEqual({ statementIndex: 0, rememberAccount: true });
  expect(ofxRequestFields(source({ sourceKey: null }))).toEqual({ statementIndex: 0 });
  expect(
    ofxRequestFields(source({ rememberAccount: false, confirmedCurrency: true, confirmedShared: true })),
  ).toEqual({ statementIndex: 0, confirmCurrencyMismatch: true, confirmSharedAccount: true });
});

it('names a new account by the bank, else by the file', () => {
  expect(suggestedAccountName(file(''))).toBe('First Bank 1111');
  expect(suggestedAccountName(file('', { accountMasked: null }))).toBe('First Bank');
  expect(suggestedAccountName(file('', { institution: null }))).toBe('bank');
});
