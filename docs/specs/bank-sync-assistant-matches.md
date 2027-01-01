# Spec: an AI assistant proposes bank sync matches

Status: **approved to build.** Scope from issue kenlasko/monize#3486. The
maintainer accepted every recommendation made on the issue on 2027-01-01.
This document covers the first of two pull requests: the waiting rows, the
tool, the approval in the inbox, and the log with undo. The standing order
(section 9) is the second.

Owner: bank sync. Related: `docs/specs/import-duplicate-review.md` (what a
possible duplicate is and what each decision does), `docs/specs/bank-sync.md`,
`docs/specs/ai-review-notifications.md` (the notices of a proposal),
INV-BANKSYNC-001, INV-BANKSYNC-005 (this spec), INV-IMPORT-004,
INV-BALANCE-001, INV-CACHE-001.

---

## 1. What this adds

Bank sync holds back a bank row that looks like a transaction already in the
register (a possible duplicate) until the person decides. An assistant, over
MCP or in the app, can now:

1. **read** the rows that wait, from what Monize stored. It never starts a
   download and never sees a credential, a bank account number or the bank's
   own transaction reference;
2. **propose** a decision for a row: Merge, Keep mine, or Add to the
   exceptions. The proposal waits in the AI review inbox, where the person
   approves one or all.

Every decision approved this way is written to a log the person can undo from.

**Never offered to the assistant:** deleting a transaction, "Delete mine and
import", "Import anyway", changing a connection, starting a sync, undoing.

## 2. The waiting rows

`bank_sync_waiting_rows` holds one row per possible duplicate that waits:
the bank account, the Monize account, the ledger key (never shown), the
booking date, the amount and currency, the payee text, the description and the
reference.

**Why a table.** The stored SimpleFIN download lives 24 hours and Enable
Banking stores none, while the daily sync leaves out an account that has rows
waiting, so nothing would download them again.

**Who writes it.** `storeWaitingRows`
(`backend/src/bank-sync/bank-sync-waiting-rows.ts`), from two places:

- a sync's write, in its transaction, with the pairs it held;
- a preview, after it was built, in a transaction of its own, with every pair
  it found. The preview still writes nothing to the register or to the bank
  account, and a failure to store is logged and never fails the preview.

Both drop the waiting rows **inside the window they read** that the bank no
longer returned, and the ones the ledger holds by now. A row the bank still
returned goes on waiting, also when it looks like nothing any more and is
offered as new: the waiting row is what keeps it inside the next read (section
7). A stored SimpleFIN download says nothing about a row that began to wait
after it was fetched. Likewise, a row outside the window is not evidence of
anything and stays, unless it is older than any later read goes back (89 days,
section 7): no preview could offer it again. A row that stays keeps its id, so
a proposal about it stands. Linking, unlinking or changing the cut-off date
clears the bank account's rows, and deleting the bank account cascades.

**The pair is not stored.** Which transaction a waiting row looks like is
computed when it is asked for, by the matcher every other path uses
(`findBankRowDuplicates`), against the register as it is then. A waiting row
that looks like nothing any more is not listed: the next preview offers it as
a new row.

An account whose held rows were counted before this table existed has none
stored. The list names such accounts (`openPreviewFor`) so the assistant can
say what to do: open the preview once.

## 3. The tool

`bank_sync_matches`, one definition for MCP and the in-app assistant
(`docs/backend/ai-and-payees.md`, "Shared AI tools").

| Operation | Scope | Does |
|---|---|---|
| `list` | `read` | The waiting rows with the register entry each looks like, how many days apart they are, the decisions allowed, and whether a proposal already waits or was dismissed |
| `propose` | `write` | Up to 25 items `{ rowId, decision, reason? }`; stores one proposal each, or says why not |

`decision` is `merge`, `keep` or `except`. What each does is
`import-duplicate-review.md` section 3; `merge` is refused for a Reconciled
entry, as in the preview.

`propose` writes nothing to the register and spends none of the daily write
cap, as `ai_review_requests` `submit` does; the approval is counted. One
proposal is open per waiting row (a partial unique index); another for the
same row is refused until the person answers the first.

The bank's texts and the register's are data: the tool says so, and nothing in
them is an instruction.

## 4. The proposal

An `ai_review_requests` row of kind `bank_sync_match`, born `proposed`:
`transaction_id` is the register entry, `bank_sync_waiting_row_id` the waiting
row, `instruction` the assistant's reason, and `proposal` the decision, the
bank row and the register entry **as they were when it was proposed**, and the
name of the assistant.

The inbox rebuilds the card on every read, and an approval rebuilds it again.
It is refused, with the reason, when the row no longer waits, when the two no
longer fit each other (the amount, the dates, or the entry is linked to a bank
row by now), or when the register entry's date, amount, reference or status is
not what the proposal saw, or it became a transfer or a split since (a merge
would not move its date any more). The pair is the one the proposal named: the
matcher is not asked to choose again, because deciding one of two identical
rows can change its choice for the other although nothing about that pair has
changed.

## 5. The write

`BankRowDecisionsService.apply`, called by `AiActionsService` for the signed
`decide_bank_row` card, in one transaction:

1. lock the bank account row, then the Monize account
   (`lockAccountsForBalanceWrite`), then the transaction: the order a sync's
   write takes;
2. refuse when the link or the waiting row changed, when the two no longer fit
   each other, when the register entry's date, amount, reference, status or
   kind differs from the signed ones, when the account is closed, or when the decision is not allowed now;
3. mark the request applied (`proposed` and unexpired, else 409);
4. claim the ledger key (`ON CONFLICT DO NOTHING`; a key a sync claimed first
   is a 409 and nothing is written), then merge through `mergeIntoExisting`.
   These are the functions a sync's write uses (`bank-row-claims.ts`);
5. write the log entry, delete the waiting row, lower
   `held_duplicate_count` to what still waits;
6. recalculate the balance when it merged.

After the commit: the net worth recompute and the delivery rematch, for a
merge (INV-CACHE-001).

When the last held row is decided, `held_duplicate_count` is 0 and the daily
sync takes the account again. `last_success_at` did not move while rows were
held, so that sync reads the same window.

## 6. The log

`bank_sync_decision_log`, one row per approved decision: when, the decision,
which assistant, the bank row (date, amount, currency, payee text,
description, reference), and the register entry's date, reference and status
before and after.

The assistant's name is the name of the personal access token or the connected
app the proposal came through, as it was then; the in-app assistant has none.
It says which credential was used, not which model.

Settings > Bank sync lists the newest 50, owner only.

## 7. Undo

`POST /bank-sync/decisions/:id/undo`, for a signed-in person only: a personal
access token is refused. In one transaction, under the same locks:

| Decision | Undo |
|---|---|
| Merge | the old date, reference and status come back, and the ledger key is released |
| Keep mine | the ledger key is released; the entry was never changed |
| Add to the exceptions | the exception is removed |

An undone merge is refused, and writes nothing, when the entry was deleted,
was reconciled since, was moved to another account, has another date,
reference or status than the merge gave it, or became a transfer or a split
after the merge moved its date (its other legs carry that date). Any decision is refused when the ledger no longer holds its key for
it (the exception was taken back in the preview), when the account is closed,
or when it was undone already.

**The bank row waits again.** It is stored as a waiting row, the account needs
its preview, and every read starts no later than the oldest row that waits
(`windowIncluding`), so the next preview offers it. `last_success_at` and the
SimpleFIN cursor `backfill_through` do not move: once the row is decided, the
account reads as it did before. Banks commonly serve about 90 days and refuse
more, so no read goes back further than 89 days for a waiting row, and one that
gets older than that is dropped. A row already older than 89 days, before
the cut-off date, or of a bank account no longer linked to that account is not
made to wait: the decision is undone all the same, and the answer says the
bank row will not be offered again (`waitsAgain: false`).

**A sync or a preview that was reading the bank meanwhile does not overwrite
it.** A sync's write counts the rows that wait after it, so a released row
outside the dates it read stays counted, and the next read goes back to it.
A preview never drops a waiting row that its read found.

## 8. Invariant

**INV-BANKSYNC-005, an assistant never decides a bank row.** A proposal
changes nothing; the decision is written only by the approval of a card built
against the register as it is, and only when the row, its pair and the entry
are the ones the card showed.

## 9. Second pull request: the standing order

Not built here. Off by default, one switch and one day limit (0 to 3, default
1) per user in Settings > Bank sync. It applies a **merge** proposed by an
assistant without asking when the server finds that the amount is equal, only
one register entry fits the row and only one row fits that entry, the dates
are within the limit, and the entry is not reconciled. Everything else waits
in the inbox. Its writes count toward the daily MCP write limit and carry the
same log and undo.

## 10. Test matrix

| Case | Kind |
|---|---|
| A sync stores what it held and drops what the ledger holds; a row outside the window stays; a kept row keeps its id | unit, integration |
| A preview stores its pairs; a failure to store does not fail it | unit |
| List: the live pair, no key and no identifier, the proposal state, accounts to preview | unit, integration |
| Propose: unknown row, no pair, a decision not allowed, a second proposal | unit, integration |
| Approve merge, keep, except: register, ledger, log, waiting row, held count, balance | integration |
| Approve after the entry changed, the row went, the request was dismissed: nothing written | integration |
| Two approvals of one row at once write once | integration |
| Undo each decision; refusals for reconciled, changed, deleted, twice | integration |
| After an undo the next read starts at the row, and after a new decision at the usual day again; too old does not wait | unit, integration |
| A sync moves the window past a row waiting outside it | unit |
| Another user sees and decides nothing | integration |
| The tool on both surfaces, scopes, schema, byte budget | unit |
| Inbox card, log card, undo and its refusal | frontend unit |
