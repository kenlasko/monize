# Spec: OFX statements and the accounts they go to

Status: **approved to build.** Scope from issue kenlasko/monize#3399 ("OFX
import: remember confirmed source accounts and validate statement
destinations"); the maintainer agreed to every choice below on the issue.

Owner: import. Related: INV-IMPORT-009 (this spec), INV-IMPORT-004,
INV-API-001, `docs/specs/import-duplicate-review.md`.

## 1. What this changes

An OFX file says whose account each statement in it is. Before this, the import
did not read it: every statement of a file went into the one account chosen, a
statement in another currency was imported at face value, and the destination
was guessed from the file's name.

Now each statement is imported on its own, its currency is checked against the
account's, and the account a person confirmed for a bank account is offered
again on the next import.

Out of scope: the trades of an investment statement (`INVSTMTRS`), which stay
unread, and QIF and CSV files, which carry no account identity and keep their
filename match. The cash rows of an investment statement (`INVBANKTRAN`) were
imported before and still are, as a statement of their own.

## 2. A statement and its source

`splitOfxStatements` (`backend/src/import/ofx-statements.ts`) cuts the file at
each `STMTRS`, `CCSTMTRS` and `INVSTMTRS` opening tag. A statement runs to the
next opening tag, whatever its closing tag does, so no row is dropped or lands
in another account's statement. A `FITID` is compared within its statement,
since a bank keeps it unique per account.

The source is read from the statement's own head, before its first row: a row
can name its counterpart's account.

| Field | From | Missing when |
|---|---|---|
| Institution | `FI`/`ORG` | absent |
| Account | `ACCTID` | absent, or only zeros, `X`, `*` and separators |
| Currency | `CURDEF` | absent, or not three letters |

The **identity** of a bank account is its kind (bank, card or investment),
`BANKID` (`BROKERID` for an investment statement; the institution's `FID`, else
its name, when there is none), `BRANCHID`, `ACCTID`, `ACCTTYPE` and `CURDEF`,
without spaces and in upper case. The type and the currency are part of it
because some institutions give one number to several
accounts. A statement with no account number has no identity, nor
has one whose number is partly hidden (a `*`, or a run of `X`) when the file
names no bank: cards of two issuers can end in the same digits. Such a
statement is never remembered and never matched; its last digits are still
shown.

## 3. What is stored

`import_source_accounts`: one row per user and bank account, with the Monize
account its statements go to.

- `identity_hash`: HMAC-SHA256 of the user id and the identity, under a key
  derived from `JWT_SECRET` (`derivePurposeKey`). The account number is never
  stored, logged or sent back.
- `key_id`: which key the hash was made with. Rows of another key are never
  read, so a bank account remembered before `JWT_SECRET` changed is unknown
  rather than another account, and they are deleted when the user next has an
  account remembered.
- `account_masked`: the last four characters, for the screen; fewer of a short
  number, so at least half of it stays hidden.

It is left out of backups: under another installation's key the hash matches
nothing. After a restore, or a change of `JWT_SECRET`, each account is
confirmed once more.

## 4. The API

`POST /import/ofx/parse` answers the whole file as before, plus `statements`
(each with `statementIndex`, `institution`, `accountMasked`, `sourceKey` and
`currencyCode`), `investmentStatements` and `rememberedSources`.

`POST /import/ofx` and `POST /import/ofx/duplicates` take:

| Field | Meaning |
|---|---|
| `statementIndex` | Which statement. Required when the file has several (400 when absent or null) |
| `confirmCurrencyMismatch` | The file's currency code is wrong; the amounts are in the account's currency |
| `confirmSharedAccount` | Two bank accounts belong in this account |
| `rememberAccount` | Remember the account once the import succeeds |

`DELETE /import/source-accounts/:id` forgets one.

## 5. The checks

`ImportSourceAccountsService.assertDestination` runs in the import's
transaction, before its first write (400, nothing written). The account is
row-locked first and read again under the lock, so two imports into one account
are checked one after the other, and the rows are written in the currency that
was checked.

| Statement | Account | Answer |
|---|---|---|
| Names a currency | Same currency | imported |
| Names a currency | Another currency | refused unless `confirmCurrencyMismatch` |
| Names no currency | Any | imported; the wizard says the currency was not checked |
| Identified | Remembered for this bank account | imported |
| Identified | Remembered only for other bank accounts | refused unless `confirmSharedAccount` |
| Not identified | Any | not compared with the remembered ones: nothing says it differs |

The server sees one statement per request, so two statements of one file sent
to one account are caught by the wizard, and by the server once the first of
them is remembered there.

**Remembering** is an upsert in the same transaction as the rows, so an import
that rolls back remembers nothing. An import whose rows were all duplicates
does remember; one where no row could be read or written does not. The unique index on
(user, bank account) keeps one row under concurrent imports, and the last to
commit wins.

## 6. The wizard

- Each statement is an entry of its own in the account step, as each file of a
  bulk import is. One that fails does not undo the others.
- The remembered account is preselected and labelled. Nothing else is: an OFX
  statement is not matched by file name.
- A remembered account that is closed, unavailable or in another currency is
  not preselected, and the step says why.
- An import started from an account keeps it for a file of one statement, and
  shows the account step when something about it needs an answer.
- "Remember this account" is ticked to begin with. "Forget" removes a
  remembered account and unticks it.
- Two bank accounts sent to one account, in the same import or because the
  account is remembered for another, and a currency that differs, each need a
  tick before the import can go on. A tick answers for the account it was made
  for; choosing another account clears it.
- Statements with no transactions are left out, and so are investment
  statements with no cash rows; the step says how many.

## 7. A limit that stays

Rows are recognized by `FITID` within a Monize account (INV-API-001). When two
bank accounts share one Monize account and both have a row with the same
`FITID`, date and amount, the second is skipped as already imported and listed
among the skipped rows. Changing the stored key would stop earlier imports from
being recognized.

## 8. Test matrix

| Case | Kind |
|---|---|
| Statements split, sources read, identity stable and distinct, missing closing tag | unit, `ofx-statements.spec.ts` |
| Key, refusals, confirmations, what is stored | unit, `import-source-accounts.service.spec.ts` |
| Which statement is imported; when it is remembered | unit, `import.service.spec.ts` |
| Two statements to two accounts, refusals write nothing, another user sees nothing, cascade, two imports at once, a currency change during one | integration, `ofx-statement-accounts.integration.spec.ts` |
| Preselection, reasons, ticks, requests | unit, `ofx-statement-review.test.ts`, `useImportWizard` and step tests |
