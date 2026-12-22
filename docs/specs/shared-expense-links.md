# Shared expense links

Specification of linking a shared expense to the person's own bank transaction,
and a transaction to a shared expense, as asked in
[discussion #3081](https://github.com/kenlasko/monize/discussions/3081).
Status: **shipped** ([tracker #3213](https://github.com/kenlasko/monize/issues/3213)).
The plan and task list are retired; this document is the specification the code
is held to. The maintainer answered the four product questions on 2026-12-22
(D1 to D4 below) and approved the rest by merging the plan.

## 1. What was wanted

- Link an existing shared entry to an existing transaction, starting from
  either one.
- Create a transaction from a shared entry, or a shared entry from a
  transaction, with the two linked when both exist.
- See on each side that a link exists, open the other side, and remove the link
  without deleting either record.

A link is **a private reference and nothing else**. The transaction stays the
record of what moved in an account; the shared entry stays the record of who
owes what.

## 2. What was true before it was built

- Shared entries and personal transactions are separate. Earlier code booked a
  shared entry into the ledger through a managed settlement account. That is
  deferred: `SharedFinanceDeferredGuard`
  (`backend/src/shared-expenses/shared-finance-deferred.guard.ts`) refuses new
  bookings, and section 0 of `docs/specs/shared-expenses-ui-polish.md` records
  why. **This plan does not reopen it.** It creates no account, no posting and
  no reclassification.
- `shared_ledger_links`, `shared_postings` and
  `transactions.shared_expense_posting_id` belong to that deferred booking.
  Existing rows can still be read and unlinked. They are not reused here:
  their triggers lock the transaction against edits, which a reference must not
  do.
- `frontend/src/app/shared-expenses/from-transaction/[transactionId]/page.tsx`
  is a stub that shows the `financeDeferred` notice, and
  `e2e/tests/shared-expenses-from-transaction.spec.ts` asserts that text.
- An `onShareExpense` prop runs through `RegisterRowActions`, `TransactionRow`,
  `MoneyRegisterRow` and `TransactionActionSheet`, but no page passes it.
- `SharedTransactionPicker` filters for eligibility in the browser, after the
  server has paged, so a page can come back empty while later pages hold
  matches.
- Entries are never deleted one by one, only reversed. They go away with their
  group. A transaction can be deleted, and two paths replace one row by another
  in one operation: the file import's duplicate "replace" and the bank sync's
  "delete and import".
- `TransactionForm` already takes a `draft`
  (`frontend/src/components/transactions/transaction-form-draft.ts`), including
  an amount typed in another currency. `SharedEntryEditor` already takes
  `initialValues`. Neither prefill needs a new mechanism.

## 3. Decisions

### Decided by the maintainer, 2026-12-22

- **D1: links only.** No balance, category, split, report, budget or net-worth
  figure changes because of a link. A 300.00 dinner paid by card is still
  300.00 of spending, linked or not.
  - *Rejected:* counting only the reader's own share. It needs the deferred
    settlement accounts, or a second accounting mechanism in their place.
- **D2: a transaction links to at most one shared entry.** The database refuses
  a second. One entry may hold several of the reader's transactions, for
  example a deposit paid in March and the balance in June.
- **D3: all four entry types can be linked:** `EXPENSE`, `REFUND`, `INCOME` and
  `REPAYMENT`.
- **D4: plan first.** The work runs as sub-issues of one tracker, started by the
  maintainer after this plan is on `main`.

### Proposed by the plan, approved by merging

- **D5: a link is private to the person who made it.** Other members never see
  that it exists, and nothing about it enters the group's journal, revision,
  activity, notifications or CSV export. Two members can each link their own
  transactions to the same entry without knowing of each other's.
- **D6: a link never locks or edits a record.** Both sides stay fully editable,
  and neither edit rewrites the other. The two amounts are shown side by side
  as they are now; the app does not compute a difference or raise a mismatch
  warning. A deposit, a tip or a bank fee makes them differ for good reasons.
- **D7: links are made by a person.** The pickers put close matches first and
  never link on their own.
- **D8: the whole transaction is linked, not one split line.** Editing splits
  deletes and rewrites the lines (`updateSplits`), so a line has no lasting
  identity to link to. A split transaction can be linked as a whole.
- **D9: the pair is checked when it is linked, and not again.** Section 5 has
  the rules. A later edit that would fail them (a void, a reversal, a changed
  payer) leaves the link in place and shows the new state.
- **D10: undoing a deletion does not bring the link back.** Deleting the
  transaction removes its link; undo restores the transaction, as it does today
  without its deliveries. Linking again takes one action. The guide says so.

## 4. Data model

One new table, in `database/schema.sql` and one migration:

```sql
CREATE TABLE IF NOT EXISTS shared_transaction_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    entry_id UUID NOT NULL,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shared_transaction_links_transaction UNIQUE (transaction_id),
    CONSTRAINT fk_shared_transaction_links_entry FOREIGN KEY (entry_id, group_id)
        REFERENCES shared_entries(id, group_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_shared_transaction_links_entry
    ON shared_transaction_links (user_id, entry_id);
```

- **Deleting either record deletes only the link.** Both foreign keys cascade
  into the link row, and nothing cascades out of it.
- **Row-level security** is the private `shared_*` form: `user_id` equals the
  effective **and** the real user, so a delegate acting for the owner reads
  nothing. The insert check also requires `shared_group_role(group_id)` to be
  non-null. A person removed from the group can therefore still see and delete
  their own link, but not make a new one.
- **The transaction is the caller's own** because the insert is one
  `INSERT ... SELECT` whose source is `transactions WHERE id = $1 AND
  user_id = $2`. There is no unique key on `(id, user_id)` for a foreign key to
  use.
- The row is never updated. Moving a link is an unlink and a link.

## 5. What can be linked

Checked on the server, in the transaction that writes the link, by one function
that every entry point calls. The pickers select with the same predicate, so
they never offer a row the link would refuse.

**The transaction** must be:

| Rule | Why |
|---|---|
| the caller's own row | the link is theirs; a joint account's other rows belong to someone else |
| not a transfer, not `VOID`, not an investment row (`linkableTransactionSql`) | none of these is a payment to or from another person; the email-receipt link already refuses the same rows |
| a register row, not a split child | D8 |
| not zero | it has no direction |
| free of a deferred booking (`shared_expense_posting_id`, `shared_ledger_links`) | the older link must be removed first |
| not linked to a different entry | D2 |

A reconciled, cleared, split or foreign-currency row **is** allowed: a link
changes nothing on it.

**The entry** must be in a group the caller can open, must not be `REVERSED`,
and must record money the caller themselves paid or received. Drafts waiting
for a rate or a date, viewers and archived groups are allowed, because a link
writes nothing to the group.

**The direction must agree.** The caller's own side of the entry comes from its
original amounts, through a helper beside `personalEffect`
(`backend/src/shared-expenses/shared-projection.ts`). It is a separate helper
because `personalEffect` answers `null` for a draft.

| Entry | The caller | Their transaction |
|---|---|---|
| `EXPENSE` | paid part or all of it | negative |
| `EXPENSE` | only has a share | cannot be linked: no money of theirs moved |
| `REFUND`, `INCOME` | received part or all of it | positive |
| `REPAYMENT` | is the sender | negative |
| `REPAYMENT` | is the receiver | positive |
| `REPAYMENT` | is neither | cannot be linked |

Amounts, dates and currencies need not match. Each refusal says which rule
failed and what to do; "already linked" names the entry it is linked to.

### Concurrency

The unique index decides two simultaneous links of one transaction: one
commits, and the other is told which entry holds it. Linking the same pair
again returns the existing link. Unlinking an already removed link succeeds.

The link takes the transaction row `FOR KEY SHARE` first, so a delete in
progress is a clean "not found". It takes no group lock: the entry's `type`
cannot change, and an entry reversed at the same moment is a state D9 already
allows.

## 6. API

All under the JWT guard, with `userId` from the token and
`assertSharedPrincipal` refusing a delegate. Paths are under
`/shared-expenses`.

| Route | Does |
|---|---|
| `POST groups/:groupId/entries/:entryId/transaction-links` | links `{ transactionId }` |
| `GET groups/:groupId/entries/:entryId/transaction-links` | the caller's own linked transactions for an entry |
| `GET groups/:groupId/entries/:entryId/transaction-candidates` | transactions that could be linked to the entry |
| `GET transactions/:transactionId/link` | the entry a transaction is linked to, or none |
| `GET transactions/:transactionId/entry-candidates` | entries the transaction could be linked to, across the caller's groups |
| `DELETE transaction-links/:linkId` | unlinks |

- **Candidates** are filtered before they are paged. The transaction list
  searches through `applyTransactionSearch`, takes account and date filters,
  and starts at 60 days either side of the entry. Order: the same currency and
  amount first (against `original_amount` for a foreign row), then the nearest
  date, then register order.
- **Register rows and the transaction detail** gain
  `sharedLink?: { id, groupId, entryId, title: string | null }`, read once per
  page beside the delivery and warranty facts (`enrichWithInvestmentLinks` in
  `backend/src/transactions/transactions.service.ts`).
  - The field is **absent** when there is no link, and for a delegate or a
    joint-account reader who does not own the link. The code filters on the
    reader itself, because `RLS_MODE` can be off.
  - `title: null` means "linked to an expense you can no longer open". It is
    never shown as "not linked".
- Entry lists and the entry detail gain `linkedTransactionCount`, for the
  caller only. `publicSharedEntry` stays as it is: no private reference may
  enter the shape that activity, export and notifications are built from.

### Create one side from the other

Both creations are **one transaction**: a refused link leaves no new record.

- **Entry from a transaction:** entry creation takes an optional
  `linkTransactionId`. The link is written inside the entry's own
  `sharedCommand`, so a retry with the same operation id returns the first
  result. The field is on creation only, not on edit or preview.
- **Transaction from an entry:** transaction creation takes an optional
  `sharedEntryId`, linked after the row is written and before the commit. A
  create answered from an existing `externalId` row links nothing. The link is written after the rules
  have run: a rule that turns the new row into a transfer makes the create
  refuse whole rather than save it unlinked. The joint
  register, imports, the assistant and MCP do not send the field, and the joint
  register refuses it.

## 7. Prefill

The reader reviews and saves; nothing is created without that.

**A transaction becomes an entry**

| Entry field | From the transaction |
|---|---|
| amount, currency | the magnitude of `original_amount` and its currency when the row has one, else of `amount` and the account's currency |
| date | the transaction date |
| title | the payee name, else the description; shown for review, because the group will see it |
| paid by | the reader, in full |
| type | negative: Expense, or Repayment to a member. Positive: Repayment from a member, Income, or Refund of an expense the reader picks |

An amount with more than the four decimals an entry can hold is left empty,
with a note saying why. It is not rounded. The note, tags, category and
attachments stay private: they are never copied. A document reaches the group
only through the existing "Share a Private Document".

**An entry becomes a transaction**

| Transaction field | From the entry |
|---|---|
| amount | **the reader's own** paid or received amount, signed; not the entry's total |
| currency | the entry's currency, entered as a foreign amount when the account's differs; the form fetches the rate and handles a missing one as it does today |
| date, description | the entry's date and title |
| payee | for a repayment, the payee linked to that person under People, if any |
| account, category | the form's own defaults; the reader chooses |

## 8. Worked examples

A group in USD: the reader, Alice and Bob, equal shares.

| # | Situation | Result |
|---|---|---|
| 1 | Expense 300.00 paid by the reader; card row -300.00, linked | Before and after: spending 300.00, card balance -300.00, the group owes the reader 200.00 |
| 2 | Alice repays 100.00; bank row +100.00, linked to the `REPAYMENT` | Bank +100.00 once, the group owes 100.00; no second row |
| 3 | The same `REPAYMENT`, linked to a -100.00 row | Refused: the entry records money received, the row is a payment |
| 4 | Expense 300.00, paid by the reader with a card (-200.00) and cash (-100.00) | Both rows link to the one entry |
| 5 | The -300.00 row of example 1, linked to a second entry | Refused, naming the first entry |
| 6 | Expense 300.00: the reader paid 120.00, Alice 180.00; create a transaction | The form opens with -120.00 |
| 7 | Expense paid by Alice alone | No link action for the reader; the entry says they paid nothing in it |
| 8 | Entry of 90.00 EUR paid by the reader, USD card; create a transaction | The form opens with -90.00 EUR as the entered amount and the rate for that date; a missing rate is handled as the form handles it today |
| 9 | Row of -98.10 USD with original -90.00 EUR; create an expense | The editor opens with 90.00 EUR |
| 10 | After example 1 the transaction is corrected to -312.00 | The entry stays 300.00; both amounts are shown |
| 11 | The entry of example 1 is reversed | The link stays and reads "Reversed" on both sides |
| 12 | The -300.00 row is deleted | The link is gone; the entry and the 200.00 owed are unchanged |

## 9. What happens to a link later

| Event | Link |
|---|---|
| Either record is edited, voided, reversed or reconciled | kept; shows the current state |
| The transaction is deleted, alone, in bulk or with its account | removed; the entry is untouched |
| That deletion is undone | not restored (D10) |
| The group is deleted | removed; the transaction is untouched |
| The person leaves the group or is removed | kept, shown as "no longer available", can be removed |
| The transaction is duplicated or posted from a schedule | the new row has no link |
| A file import or bank sync **replaces** the row | carried to the replacing row in the same transaction, beside `holdDeliveriesOf` and `carryHeldDeliveries`; not when the person has left the group, because the policy lets nobody link into a group they are not in |
| The transaction is moved into a joint account | refused until it is unlinked (`assertNothingLeftBehind`): the move writes a row owned by someone else |
| Backup and restore | restored between the restored transaction and the restored group copy; a link whose group is not in the backup is not exported |
| Support backup | excluded, like the other private shared tables |
| Account erasure, demo reset | removed with the user |

## 10. Screens

**Shared Expenses**

- The entry detail gains **Linked transactions**: date, payee, account and
  amount of each, with **Open**, **Unlink**, **Link a transaction** and
  **Create a transaction**. When the reader's money did not move in the entry,
  one sentence says so in place of the actions.
- The entry table shows a link marker with an accessible name.
- The transaction picker is a new component on the candidate endpoint.
  `SharedTransactionPicker` belongs to the deferred booking and is left alone.
- `/shared-expenses/<group>?entry=<id>` opens that entry, so both sides can
  link to each other.

**Transactions**

- A linked row carries a badge in every register style (Classic, Money,
  Pebble, Folio) and in the phone layout, beside the delivery badge. It opens
  the entry.
- The saved transaction's form shows a **Shared expense** section in every form
  style: the group, title, date, state and the reader's own amount, with
  **Open** and **Unlink**; or **Link to an expense** and **Create a shared
  expense** when there is none. Delegates and other owners' joint rows do not
  get the section.
- The row menu's existing **Split With People** action is connected. It opens
  the from-transaction page, which now offers both choices: create an entry in
  a group, or link to an existing one.

Unlinking asks for confirmation and says that both records stay. Every string
is translated, and amounts go through the existing money formatter.

## 11. Invariants

Added to `docs/system-invariants.md` by the task that enforces each:

| ID | Rule | Mechanism |
|---|---|---|
| SE-013 | Linking or unlinking changes no transaction, balance, group entry, revision or activity | the link functions write one table; an integration test compares both sides before and after |
| SE-014 | A transaction is linked to at most one shared entry, always its owner's | the unique index, and the owner-filtered `INSERT ... SELECT` |
| SE-015 | A link is visible only to the person who made it | the private policy, the reader filter in the projections, and its absence from `publicSharedEntry` |

Also touched: SE-003 (membership grants no private access) and SE-010 (a
restore makes an independent group copy).

## 12. Missing information

- **The entry cannot be opened any more:** the transaction side says so and
  offers Unlink. The app does not guess or cache the title.
- **The entry is a draft without a rate:** the reader's original amount is
  shown in the entry's currency. No converted figure is shown.
- **A list or a link failed to load:** an error with a retry, never "not
  linked" or "no matching transactions".
- **No candidates:** the message names the date window and offers to widen it.

## 13. Tests

| What | Kind |
|---|---|
| Every row of the two tables in section 5, accepted and refused, with nothing written on a refusal | unit and integration |
| Examples 1 to 12 | integration for 1 to 7 and 10 to 12; component for the prefills in 6, 8 and 9 |
| Two connections link one transaction to two entries: one succeeds, one link row exists | two-connection integration |
| Link while the transaction is deleted; the same operation id twice; the same pair twice | integration |
| Another member, a delegate, a removed member and a joint-account reader see no link, with RLS on and off | integration |
| Group activity, notifications, revision and CSV export are identical before and after a link | integration |
| A refused link leaves no entry, and no transaction with its balance unmoved | integration |
| Import replace and bank-sync replace carry the link; a joint move refuses; a rolled-back replace keeps the old link | integration |
| Backup and restore round trip, including a link to a group outside the backup | integration |
| Badge and section in every register and form style; hidden for a delegate | component |
| Link, open, unlink and create, from both sides | Playwright |

## 14. Out of scope

- Settlement accounts, "my share" reports and any change to spending figures.
- Linking a split line, linking many transactions at once, and an `is:shared`
  search filter.
- Automatic linking, and links in transaction rules.
- Assistant and MCP tools that read or write links.
- Repairing `SharedTransactionPicker` or removing the deferred booking code.
