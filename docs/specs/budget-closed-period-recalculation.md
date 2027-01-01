# Recalculating a closed budget period

Specification of issue #3499 (discussion #3487): a transaction entered, edited
or deleted in a month whose budget period has closed changes that period's
figures, and every carry after it. Written from the maintainer's answers of
2027-01-01 (all four recommendations accepted).

## 1. Decisions

1. **Automatic.** There is no setting and no button.
2. **The database marks the month.** Statement triggers on the ledger tables
   record the month in the transaction that changes it, so no write path can
   forget to.
3. **A period is recalculated with the settings it was closed with**, saved on
   the period by every close from this release on. A period closed earlier has
   none saved and uses the budget's settings of today.
4. **Nothing moves at the upgrade.** A period already out of date stays so
   until a transaction of its month next changes. That first recalculation
   reads the whole month again, so it also picks up every earlier late edit.

## 2. What a change marks

`budget_ledger_changes` holds `(user_id, month, txid, rates_seen)`. An `AFTER ... FOR EACH
STATEMENT` trigger per event on `transactions`, `transaction_splits`,
`investment_transactions` and `investment_transaction_charges` inserts the
months its rows are in, once per transaction, when the person has a budget
period over that month.

- A move of date marks both months. A transfer leg marks its linked leg's
  month too, since each leg is read through the other, and a split parent the
  months of the legs that name it.
- An update marks only when a column a budget actual reads changed value. A
  new description, or a status other than to or from VOID, marks nothing.
- An update's old and new rows are joined through `EXECUTE`. A plain statement's
  plan is kept for the connection, and the nested loop planned for a one-row
  edit took over a minute on the next update of 20,000 rows.
- The mark is an insert with no unique index, so a writer never waits for
  another writer or for a recalculation.
- An OPEN period's month is marked as well: a close may be reading that month
  while the change is still uncommitted (section 5).

Not a change to a transaction, so not marked: an exchange rate stored or
corrected later, a category moved under another parent, an edit to the budget.
Each is picked up when something else marks the month.

One exception. A backdated foreign amount can be recalculated before its rate
arrives (an import fetches the history after it commits). The month then records
the converted part, as a close does, and keeps a mark with the number of rates
stored for it (`rates_seen`). It is due again once that number changes, so it is
completed when the rate is stored and is not worked out again before.

## 3. When it runs

`BudgetPeriodRecalcService.settle(userId)` takes the person's marks and
recalculates. It runs

- after a write, on the debounced post-commit seam every balance-moving write
  passes (`NetWorthService.triggerDebouncedRecalc`), and
- before a budget is read (`BudgetsService.findOne` and the newest-budget
  read, the budget alerts, the trivia loader, the backup export), so a write
  that missed the seam, or a process that stopped, leaves no stale page.

It runs as the budget's owner even when a delegate is the reader: a delegate
reads a cross-currency transfer at the market rate, and that figure would be
saved for the owner.

With no mark it costs one indexed read. A failure is logged, rolls back and
leaves the marks, so the next read tries again.

## 4. What is recalculated

For each budget, from the earliest marked month to the open period:

| Period | Actuals | Carry in | Allocation |
|---|---|---|---|
| closed, marked | read again | the previous period's new carry out | as recorded; an income-linked budget's from the month's income |
| closed, not marked | as recorded | the previous period's new carry out | as recorded; a percentage line its first carry reaches is allocated from the recorded income |
| open | live | the previous period's new carry out | as recorded |

- **Only what moved is written.** A line whose actual, allocation and carry in
  are all unchanged keeps its recorded carry out, and a carry that did not
  change stops there. A bucket follows the same rule.
- **The plan is not touched**: `budgeted_amount` of a fixed budget, bucket
  targets and `total_budgeted` stay as recorded.
- **A line added to the budget later** has no row in the period and gets none.
- **A line removed from the budget later** has lost its row. Its spending stays
  in the period's totals: read again from the saved settings, or, for a period
  without them, left in the total as recorded, which then moves by the change
  of the remaining lines. An income-linked budget then allocates from that
  total, which still holds a removed line's income. One case cannot be told
  apart without saved settings: a float counts what no line counts, so it takes
  over the removed line's spending and the total is the sum of the lines.
- **The `transfersInAsIncome` figure** is in no row, so without saved settings
  its recorded part is the recorded Transfer Funding less the funding rows, and
  the totals move by its change too. Where Transfer Funding was never recorded,
  that part cannot be told from a removed line's income and stays as it is.
  A removed transfer income line whose account the switch does not count cannot
  be told from the switch's figure either, and leaves the totals with it.
- **A deleted category's transactions** moved to another category (or to none),
  which is a change to each of them: a month closed with a line for it no longer
  counts them, as it would not after the same edit by hand.
- **A deleted bucket's row** (`bucket_id` NULL) is left as it is.
- Transfer Funding that was never recorded (`NULL`) stays unknown.

No email is sent again and no alert is raised for a closed period. The alerts
of the open period read its new carry from their next run.

### Example

Groceries, 600 a month, rollover Monthly, no cap.

| | January spent | January carries | February has |
|---|---|---|---|
| closed on February 1 | 550 | 50 | 650 |
| 30 dated January 30, entered February 3 | 580 | 20 | 620 |
| that receipt deleted | 550 | 50 | 650 |
| that receipt moved to February 2 instead | 550 | 50 | 650, 30 spent |

If February has closed as well with 640 spent: its carry out goes from 10 to
-20, and March has 580.

## 5. Concurrency

`settle` is one transaction, in this order:

1. lock the person's budgets `FOR NO KEY UPDATE`, by id;
2. delete the marks, returning their months;
3. lock the budgets' periods from the earliest month, oldest first, and look
   again until no new period appears;
4. read the ledger and write.

- **A write committing at any moment is counted.** Its mark is either deleted
  in step 2, in which case it had committed and step 4 sees it, or it is not
  visible yet and survives for the next run.
- **A close that read the ledger before the write committed** still holds the
  OPEN period's row lock. Step 3 waits for it, then finds the period CLOSED and
  reads it again, and finds the period that close opened.
- Two runs for one person queue on the budget rows; the second finds no mark.
- A whole-account wipe (`lockOwnedBudgets`) and the removal of a line lock the
  budget first too, before the period rows they delete.
- A close takes only the open period, and a plan save the budget first, so
  neither can deadlock with this order. Buckets are locked `FOR SHARE` before
  their rows are written, as the close does.

## 6. Storage

- `budget_ledger_changes`: user-owned, with its policy. In no backup; the
  export settles first, and again (three times at most) while its snapshot still
  holds a mark. A restore clears what its own writes marked, so restored periods
  keep the figures they were saved with.
- `budget_periods.close_settings` (JSONB, nullable): the excluded accounts, the
  transfers-in switch, whether the budget was income-linked, every line (its
  category or account, direction, amount, subcategory switch, rollover type and
  cap, bucket) and every bucket's carry-over and cap. `NULL` while open and for
  a period closed before this release. It travels in a backup, and is left out
  of the support backup because it holds amounts.

## 7. Tests

| Claim | Where |
|---|---|
| The example above, a delete, a date move, two closed periods, a cap, buckets, income-linked | integration, PostgreSQL |
| Every table and event marks; an irrelevant update does not; another person's month is not marked | integration, PostgreSQL |
| A write uncommitted during a close is counted after both commit | integration, two connections |
| Settings changed after the close do not move the period | integration and unit |
| A period without saved settings moves by its lines' change | unit |
| A restore leaves no mark and keeps the figures; the saved settings follow the restored ids | integration, PostgreSQL |
| Alerts and the trivia question settle before reading the carry | unit |
| An untouched line keeps its carry | unit |
