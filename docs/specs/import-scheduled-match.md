# Spec: matching imported rows with scheduled bills and deposits

Status: **approved to build.** Scope from issue kenlasko/monize#3422
("Scheduled Bills and Deposits not recognised with imported transactions").
The maintainer agreed every recommendation listed there: the imports covered,
showing exact matches before posting them, the tolerances, the difference on
one line, "not the same" as the default of an uncertain match, the schedules
included, and matching occurrences in order.

Owner: import. Related: INV-IMPORT-010 (this spec), INV-IMPORT-004,
INV-OCCURRENCE-001, INV-OCCURRENCE-003, INV-PAYROLL-002, INV-BALANCE-001,
INV-CACHE-001, `docs/specs/import-duplicate-review.md`.

---

## 1. What this adds

A file import compares its rows with the transactions already in the account
(`docs/specs/import-duplicate-review.md`). It did not look at a bill or a
deposit that is still due, so its row was written beside the schedule and the
person rebuilt the splits by hand. Now a row that looks like a due occurrence
is shown beside it, and on the person's word the occurrence is posted **in
place of** the row: with the schedule's payee, category, splits, tags and
description, and the bank's date, amount and reference.

Covered: CSV, QIF and OFX imports into one account
(`ImportService.importParsedTransactions`). Bank sync is a follow-up. The
Microsoft Money, KMyMoney and multi-account QIF imports, and investment files,
are not compared.

## 2. Which schedules

Active schedules whose account is the destination account and whose currency is
the account's: bills and deposits, split ones, and transfers **paid from** the
account into another of the user's own accounts. Left out:

- a scheduled investment trade, and a split that carries an investment line;
- a loan's scheduled payment when an enabled import rule settles that loan
  (`settle_loan_installment`): the rule already claims the occurrence for the
  bank's row;
- a bill in a foreign currency that is split or estimated: its lines, or its
  biller-currency figure, cannot be stated from the bank's amount;
- a transfer into an account that is closed or is not the user's own.

A split with a line that pays such an account has no amount to compare: the
posting would refuse that line.

An occurrence whose amount is unknown (`ScheduledOccurrenceService` answers
`null`) matches nothing: there is no figure to hold the row against. It still
holds its place in the order of section 4. An occurrence already claimed
(a settlement rule claims ahead of the schedule's next due date) is not due:
it is not listed and blocks nothing.

## 3. The matching rule

Only rows the account does not hold yet are considered
(`scheduledMatchCandidates`, `backend/src/import/scheduled-match-rows.ts`):

- the rows the duplicate check compares that it paired with no existing
  transaction;
- a row it paired with a transaction dated more than 3 days from it, but only
  with an occurrence dated nearer to the row than that transaction (see
  "Possible duplicates" below);
- the transfers and loan payments, which that check leaves out, when the
  account has no transaction of the same amount dated within 3 days of it.
  That is under half a week, narrower than the duplicate window
  (`docs/specs/import-duplicate-review.md` section 2), so a weekly or
  fortnightly transfer is not taken for the previous one. A transaction another
  row pairs with more than 3 days away still counts as this transfer. When the file
  names the other account, only a schedule that pays that account matches; an
  account the import has yet to create matches nothing;
- of rows repeating one bank id, date and amount, the first: the import skips
  the others.

**Possible duplicates.** The duplicate window reaches 10 days
(`docs/specs/import-duplicate-review.md` section 2), so last week's posting of a
weekly bill pairs with this week's row. Between that transaction and a due
occurrence the closer date wins:

- The occurrence is dated nearer to the row than the transaction, and matches
  it: the row is listed only as a scheduled match, never as a possible
  duplicate. Left unconfirmed, it is imported as usual.
- The occurrence is as near as the transaction, or farther: the row stays a
  possible duplicate and is not listed here.
- The nearer occurrence is blocked (section 4): it cannot post, so the row
  stays a possible duplicate and is not listed as blocked.
- The transaction is dated within 3 days of the row: the row stays a possible
  duplicate whatever is due. A payment entered by hand a little before its due
  date is then not posted a second time.

Only the row that loses its pair changes; no other row is paired with the
transaction it leaves.

A row and an occurrence are a **match**
when all of these hold, on the occurrence's date (an override may have moved
it) and its effective amount (INV-OCCURRENCE-003; for a split, its lines):

| Field | Exact | Possible |
|---|---|---|
| Amount | equal | same direction, at most 10% of the scheduled amount apart |
| Date | the same day | at most 7 days apart, and under half the schedule's cycle (`tradeScheduleWindowDays`) |
| Payee | the payee's name or an alias matches | the name is similar, or any payee when amount and date are both equal |

A payee is compared by its name and by its aliases (`matchesAliasPattern`); a
schedule without a payee is compared by its own name. Names are similar when,
without case, accents, store numbers and company suffixes
(`normalizePayeeName`), they are equal, one contains every significant word of
the other, or they are at least 75% alike. Names that are equal only once
normalized are similar and not a match: "Car Loan 1" and "Car Loan 2" both
normalize to "car loan".

**One to one.** Exact matches are taken first, then the closest date, then the
closest amount, then the better payee (a match, then similar, then any), then
the row's position; a row or an occurrence already taken
is skipped. `matchScheduledOccurrences`
(`backend/src/import/match-scheduled-occurrences.ts`) is the one
implementation.

Occurrences are listed up to a week after the file's last row, and never past
`SCHEDULED_MATCH_HORIZON_DAYS` from today: a mistyped year in one row matches
nothing.

## 4. Occurrences are matched in order

A schedule can only post its next due occurrence. So a schedule's matches run
from that occurrence onwards without a gap, in the order the rows are written
(by date, then position). An occurrence behind an unmatched one is not
offered: the row is listed as **blocked**, with the date of the occurrence
that has to be posted or skipped first, and is imported as usual.

The same holds for the person's choices: a later occurrence is posted only
when every earlier one of the same schedule is. The wizard shows it so; the
server refuses the request otherwise (400).

## 5. The review and the import

`POST /import/{qif,ofx,csv}/duplicates` answers, beside `rows`,
`scheduledMatches` and `scheduledBlocked`. The step before the import lists
them side by side. An exact match starts as "post the scheduled transaction";
any other starts as "not the same" (the row is imported and the bill stays
due).

**The amount is the bank's.** The occurrence posts at the row's amount. When a
split's lines add up to something else, the difference goes on one line the
person picks, by default the largest category line; when the difference would
turn that line from money out into money in (or the other way round), the
largest line that keeps its direction. The request carries the
amount of every line as shown, so what is posted is what was reviewed.

The lines shown are those the occurrence would post: an override's own lines;
for a loan payment the projection's principal, interest, extra principal and
fees for that occurrence (`projectLoanOccurrencesMany`); otherwise the template
in the currency's smallest unit (`bookTemplateAtMinorUnit`). A payroll
deduction is shown under its yearly maximum (INV-PAYROLL-002), for the year the
row's date falls in: that is the date it posts on. What the schedule's earlier
matches in the file take of the maximum is not there for a later one. The match
itself compares the amount on the due date, and is exact only when the amount
it would post is the row's.

**Several files in one import.** Each is checked against the accounts as they
are now, but they are imported in turn, so what the first does changes what the
second finds. A schedule is therefore offered in the first file that lists it;
in a later one its matches are held, with the advice to import the files one at
a time. A match is held too when another file goes to an account its posting
writes in (a transfer, or a split's transfer line): that file holds the other
side, which would be written twice.

**Import.** The body gains `scheduledPosts: [{ row, scheduledTransactionId,
occurrenceDate, overrideId, lines? }]`: the matches the person confirmed.
Everything else is imported as before, so a client that does not know the
field posts nothing.

1. Before the import's transaction the matches are made again through the same
   functions. A post that is not a match now refuses the import (409); lines
   that do not name the occurrence's lines or do not add up to the row's
   amount, a repeated row, or a gap (section 4) refuse it too (400). Transfers
   are prepared here, because their authorization reads under another identity
   (`TransactionTransferService.prepareTransfer`), and the exchange rates a
   split's transfer lines need are resolved, because a missing one is fetched.
2. Inside the transaction, before the first write, the schedules are locked in
   id order, with their payroll deduction categories after them, ahead of the
   account rows as `ScheduledTransactionsService.post` takes them, and compared
   with what step 1 read. A schedule, override or line that changed, or a
   confirmed row that is a possible duplicate or already imported by now,
   refuses the import (409). Nothing was written.
3. Each confirmed row posts its occurrence through
   `ScheduledTransactionsService.post`, in the row's savepoint, pinned to the
   occurrence (`occurrencePin`). The posted row gets status Cleared, and the
   OFX bank id when no other row of the account holds it, so the next download
   recognizes it. For a transfer both go on the imported account's leg only.
   `created_at` follows the row's place in the file, on both legs, so postings
   and rows of one day keep the file's order in the register.
4. What a posting does after its commit (net worth, the next loan
   installment, the estimate, the history entry whose undo rewinds the
   schedule) is collected and run after the **import's** commit. The history
   entries are written one after the other, in the order the occurrences were
   posted, so undo rewinds the last one first. A row that fails contributes
   nothing.

A row whose posting is refused inside its savepoint (a deduction that reached
its yearly maximum through an earlier row of the same file, say) is reported
as an error like any other row, with neither the row nor the posting written.
The later rows of the same schedule are then reported too, naming that reason:
its occurrences post in order (section 4).

The result counts them in `scheduledPosted`, not in `imported`.

## 6. Examples

Rent, monthly, -1,500.00, payee "Oakwood Homes", alias `OAKWOOD*`, next due
2026-02-01:

| Row | Answer |
|---|---|
| 2026-02-01, -1,500.00, "OAKWOOD 4471" | exact |
| 2026-02-03, -1,500.00, "OAKWOOD 4471" | possible (date) |
| 2026-02-01, -1,500.00, "Oakwood Homes Inc", without the alias | possible (payee similar) |
| 2026-02-01, -1,500.00, "TRANSFER 99" | possible (amount and date equal) |
| 2026-02-03, -1,500.00, "TRANSFER 99" | none (payee) |
| 2026-02-01, -1,650.00, "OAKWOOD 4471" | possible (exactly 10%) |
| 2026-02-01, -1,650.01, "OAKWOOD 4471" | none |
| 2026-02-01, +1,500.00, "OAKWOOD 4471" | none (direction) |
| 2026-03-01, -1,500.00, "OAKWOOD 4471", no row for February | blocked by 2026-02-01 |

Mortgage, -1,000.00 = principal -600.00 (transfer) and interest -400.00; row
-1,010.00: the difference -10.00 goes on interest (-410.00) unless the person
picks principal (-610.00).

## 7. Test matrix

| Case | Kind |
|---|---|
| Section 6's tables, one to one, order, gaps | unit, `match-scheduled-occurrences.spec.ts` |
| Which rows: transfers, loan payments, repeated bank ids | unit, `scheduled-match-rows.spec.ts` |
| A possible duplicate and a nearer occurrence: nearer, as near, blocked, within 3 days | unit, `scheduled-match-rows.spec.ts`, `match-scheduled-occurrences.spec.ts`, `import-scheduled-match.service.spec.ts`, `import-duplicates.spec.ts`; integration, `import-scheduled-match.integration.spec.ts` |
| Which schedules, lines, loans, unknown amounts, the fingerprint | unit, `scheduled-import-occurrences.service.spec.ts` |
| Decisions refused before any write | unit, `import-scheduled-match.service.spec.ts` |
| Posting in the import's transaction: splits, transfer, balance, two occurrences, undo entry, recognition of a second download, rollback of a failed row | integration, `import-scheduled-match.integration.spec.ts` |
| The step: defaults, the difference line, dependent occurrences, the request | unit, step and wizard tests |
