# Split history of a security

Specification of the split history a security carries, and of showing every
stored split ratio. Raised by issue #3324 and approved there on 2026-12-26.

## Goal

A person can see which stock splits a security had, add one, correct one and
delete one, without any share count or cost changing. A Microsoft Money import
fills the history from the file.

## Why

Money records a stock split in `SEC_SPLIT` and does not leave a transaction for
it. Where it is measured (Money 99 and 2000), recording a split rewrites every
trade before it, so the trades an import reads already include it. The importer
therefore never applies a split (`backend/src/import/mny/README.md`), and until
now it named the split in a warning and dropped it: nothing in Monize showed
afterwards that the split had happened.

## Two records of a split

| | Stock Split transaction | Split history entry |
| --- | --- | --- |
| Stored in | `investment_transactions`, action `SPLIT` | `security_splits` |
| Belongs to | one account and one security | one security |
| Changes shares | multiplies the position by its ratio (FIN-003) | never |
| Written by | a person, a schedule, the QIF, CSV and KMyMoney imports, the assistant | a person on the security's page, the Money import |
| Use it when | the trades before it hold the old share counts | the share counts already include it |

## Rules

- **SSH-1.** A split history entry never changes a holding, a balance or a
  cost basis. No service that computes one reads `security_splits`;
  `backend/src/securities/security-splits.guard.spec.ts` lists the only files
  that may name the table or its entity.
- **SSH-2.** An entry is a date and a ratio of new shares to old shares, both
  above zero, kept as the two numbers that were announced (3 for 2 is `3` and
  `2`, never `1.5`).
- **SSH-3.** A security has at most one entry per date
  (`uq_security_splits_security_date`). A second one is refused with 409, and an
  import leaves an entry already stored for the date as it is, so importing the
  same file again keeps a corrected ratio. An entry moved to another date, or
  deleted, no longer holds the file's date, and a second import adds the file's
  split again; the history keeps no trace of what was removed.
- **SSH-4.** `source` says where the entry came from: `MANUAL` or
  `MICROSOFT_MONEY`. Changing the date or the ratio of an imported entry makes
  it `MANUAL`, because the figures are no longer Money's.
- **SSH-5.** The Money import writes an entry for each `SEC_SPLIT` row that
  names an imported security, a date and a ratio other than 1, for every Money
  version. The annual 1:1 rows some funds record are left out. Only a Money Plus
  file still raises `securitySplitNotApplied`, because only there is it not
  measured that the trades already include the split.
- **SSH-6.** Deleting a security deletes its entries; they do not block it. The
  delete's undo record keeps them, so undoing the delete brings them back, and a
  replay that removes the security again (the redo of its delete, the undo of
  its creation) records them as they are then
  (`backend/src/securities/security-split-undo.ts`).
- **SSH-7.** Every surface that prints a `SPLIT` transaction's quantity prints
  its ratio (`frontend/src/lib/split-ratio.ts`; text the server writes, such as
  an MCP confirmation, uses `backend/src/securities/split-ratio.util.ts`),
  whatever the ratio is. The ratio is what the position was multiplied by, so
  hiding one hides why the share count is what it is.
- **SSH-8.** A support backup carries the entries only when it carries the price
  history: a split's date and ratio name a masked security as its prices do.

## Out of scope

- Bonus shares, and first-in first-out lots: a separate issue and spec.
- Turning Money's splits into Stock Split transactions, which would need every
  earlier trade converted back to its original share count.
- The assistant and MCP tools: the history is not offered to them.

## Test matrix

| Case | Where |
| --- | --- |
| Create, list newest first, edit, delete; another user's security refused | `backend/src/securities/security-splits.service.spec.ts` |
| Undoing a security's delete, or redoing its creation, brings its entries back | `backend/test/integration/security-splits.integration.spec.ts` |
| A support backup leaves them out unless prices are included | `backend/src/backup/support-backup/support-backup.service.spec.ts` |
| A second entry on one date is a 409 | same, and `backend/test/integration/security-splits.integration.spec.ts` |
| An entry leaves the holding and the ledger as they were | `backend/test/integration/security-splits.integration.spec.ts` |
| Money rows to entries, 1:1 and unusable rows left out | `backend/src/import/mny/map/map-investments.spec.ts` |
| A real Money 99 file's two splits | `backend/src/import/mny/mny-parser.service.spec.ts` |
| Importing twice adds no second entry for a date and keeps a corrected ratio | `backend/test/integration/security-splits.integration.spec.ts` |
| Ratios of 5, 10 and 20 for 1 are shown and prefilled | `frontend/src/lib/split-ratio.test.ts` and the component tests |
| An MCP confirmation states a `SPLIT` by its ratio, on create and on edit | `backend/src/securities/split-ratio.util.spec.ts`, `backend/src/mcp/tools/investments.tool.spec.ts` |
