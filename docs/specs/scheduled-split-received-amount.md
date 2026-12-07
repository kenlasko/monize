# Spec: received amounts on scheduled split transfer lines

Status: approved on issue #2853 (2026-12-07) and implemented on
`claude/issue-2853`. Section 10 records the three decisions; sections 1 and 2
describe the tree as it was before, which is why the design is what it is.

It continues [`split-cross-currency-transfer.md`](./split-cross-currency-transfer.md),
whose section 7 left scheduled transactions out of scope. Read that spec,
`docs/financial-semantics.md` sections 2 and 5, and INV-OCCURRENCE-003 and
INV-SPLITFX-001 to -003 in `docs/system-invariants.md` first.

## 1. What existed before (verified against the tree, 2026-12-07)

- A scheduled split's lines live in `scheduled_transaction_splits`; an
  occurrence override replaces them with the `splits` JSONB of
  `scheduled_transaction_overrides`; the Post dialog may send its own inline
  lines (`InlineSplitDto` in `post-scheduled-transaction.dto.ts`). None of the
  three carries a received amount.
- `ScheduledTransactionsService.post` builds the posted split from the inline
  lines, else the override's, else the template's, and hands it to
  `TransactionsService.create`. A cross-currency transfer line is therefore
  converted by `resolveSplitTransferAmount` at the market rate for the posting
  date, and refused with `transferRateUnavailable` when there is none.
- A plain scheduled transfer has no received amount either: `post` calls
  `prepareTransfer` with the sent amount alone.
- The three scheduled editors (`ScheduledTransactionForm`, `OverrideEditorDialog`,
  `PostTransactionDialog`) render `SplitEditor` without `crossCurrencyTransfers`,
  so a transfer line to another currency shows one amount.
- `ScheduledOccurrenceService` reports an occurrence's `transferLines` as
  `{ transferAccountId, amount, categoryId }` in the schedule's currency.
  `BalanceForecastService` withholds the forecast of an account that only
  receives such a line in another currency (gap `crossCurrencyTransfer`); it
  does not convert it.

The consequence a user meets: posting a bill whose split sends CAD to a USD
account credits the market conversion, and the amount the bank actually
credited can only be entered by editing the posted transaction afterwards.

## 2. The question that decides the design

The first spec defines a received amount as a fact about one transfer: what
arrived. A posted transaction can hold that fact. A schedule describes
occurrences that have not happened, so there are three places a figure could
live, and they are not equally sound:

| Level | What the figure would mean | Storage | Assessment |
|---|---|---|---|
| A. The posting | What this occurrence credited, stated as it is posted | none (request field) | A fact at the moment it exists. Recommended. |
| B. One occurrence's override | What this one occurrence is expected to credit | a key in the override's `splits` JSONB | A dated expectation for one occurrence. Recommended. |
| C. The template line | What every future occurrence credits | new columns on `scheduled_transaction_splits` | A standing fixed rate. Not recommended; see 2.1. |

### 2.1 Why the template is the weak place

A template line that fixes both the amount sent and the amount received fixes
the rate for every future date. That is the opposite of INV-FX-001 (a rate for
a date is the newest observation on or before it), and it would make a split
line able to do what a plain scheduled transfer cannot.

The other reading, a fixed received amount with a floating sent amount ("send
whatever buys 500.00 USD"), is the `original_amount` design of a plain
foreign-currency bill. `resolveScheduleFx` already refuses it for a split, for
a reason that still holds: the lines must sum to the parent's total, so a line
re-derived when the rate moves changes the total of a split whose other lines
did not move.

Level C is therefore specified below (section 6) so it could be chosen; A and
B were approved without it.

## 3. Invariants

Catalogued in `docs/system-invariants.md` as INV-SCHEDSPLITFX-001 to -003.

- **INV-SCHEDSPLITFX-001 (posting).** A posted occurrence's cross-currency
  transfer line credits the received amount stated for it, through the same
  code as a hand-entered split (`statedSplitTransferCounterpart`,
  INV-SPLITFX-001): the inline line's figure first, else the override line's
  when it still applies (002), else the market conversion for the posting date.
  An inline line that omits the field and continues an override line (same id,
  target and amount) keeps that line's figure; `null` is the dialog's emptied
  field and asks for the market conversion. No rate and
  no stated figure refuses the posting before anything is written, as today.
  The refusals of INV-SPLITFX-001 (b) apply unchanged: a figure on a line that
  is not a transfer, a same-currency figure that differs, zero on one side only.
- **INV-SCHEDSPLITFX-002 (a stored figure belongs to one pair).**
  A received amount stored on an override line is stored with the currency
  pair it was stated for (`transferTargetFromCurrency`, `transferTargetToCurrency`,
  derived on the server from the two accounts, never accepted from the
  request). At posting and on every read it applies only while the schedule's
  account and the line's target still have those currencies
  (`applicableReceivedAmount`); otherwise, and for a figure with no recorded
  pair, it is ignored and the line converts at the market rate. This is the
  rule the investment lines already follow for `exchangeRateFromCurrency` /
  `exchangeRateToCurrency`. The line's amount needs no such test: the figure
  is stored on the line it was stated for and the two are rewritten together,
  the editor re-deriving a figure it filled and keeping one the user typed.
- **INV-SCHEDSPLITFX-003 (the occurrence says what it would credit).**
  `OccurrenceTransferLine` carries `receivedAmount` and
  `receivedCurrencyCode`: the figure that applies under 002, and neither field
  when none is stated. A consumer never derives one from `amount`. This
  extends INV-OCCURRENCE-003: every surface reads the line's received amount
  from `ScheduledOccurrenceService`, not from the override JSON.

Unchanged: the line `amount` stays in the schedule's currency and the lines
still sum to the occurrence's total; `effectiveAmount` and
`settlementAccountId` do not move; an auto-posted occurrence has no dialog and
uses the override's figure when one applies, else the market rate.

## 4. Truth table: what a cross-currency line credits at posting

| Inline line states one | Override line states one | Override pair still matches | Market rate for the date | Credited |
|---|---|---|---|---|
| yes | any | any | any | the inline figure, implied rate stored |
| no | yes | yes | any | the override figure, implied rate stored |
| no | yes | no | yes | market conversion |
| no | no | -- | yes | market conversion |
| no | yes | no | no | refused, `transferRateUnavailable` |
| no | no | -- | no | refused, `transferRateUnavailable` |

A same-currency line ignores the table: both sides move the same amount, and a
stated figure that differs is refused.

## 5. Numerical examples

Schedule in a CAD account, monthly, total -100.00: a transfer line of -40.00 to
a USD account and a category line of -60.00. Market rate CAD to USD 0.73.

| Case | Stated | Counterpart | Stored rate |
|---|---|---|---|
| Posted from the dialog, nothing typed | prefill 29.20 | +29.20 USD | 0.73 |
| Posted from the dialog, 28.75 typed | 28.75 inline | +28.75 USD | 0.71875 |
| Override states 28.75, auto-posted | 28.75 override | +28.75 USD | 0.71875 |
| Override states 28.75, posted from the dialog with the line changed to -50.00 | 28.75 inline (a stated figure is not re-priced when the amount moves; the user corrects it) | +28.75 USD | 0.575 |
| Nothing stated, posted from the dialog with the line changed to -50.00 | prefill 36.50, re-derived | +36.50 USD | 0.73 |
| Override states 28.75, then the target becomes a EUR account | none applies | market CAD to EUR | market |
| No rate for the date, nothing stated | -- | refused | -- |
| No rate for the date, 28.75 typed | 28.75 inline | +28.75 USD | 0.71875 |

## 6. Schema

**Levels A and B need no DDL.** The inline figure is a request field. The
override's lines are JSONB; the three new keys (`transferTargetAmount`,
`transferTargetFromCurrency`, `transferTargetToCurrency`) are optional, so
every stored override reads as "none stated" and no backfill is needed. The
DTO bounds the figure as `CreateTransactionSplitDto.transferTargetAmount`
does (`@IsMoneyAmount`, `@Min(0)`, the same maximum).

**Level C, only if chosen**, is one migration with `database/schema.sql` in
the same commit (checklist in `database/CLAUDE.md`):

```sql
ALTER TABLE scheduled_transaction_splits
  ADD COLUMN IF NOT EXISTS transfer_target_amount NUMERIC(24, 8),
  ADD COLUMN IF NOT EXISTS transfer_target_from_currency VARCHAR(3),
  ADD COLUMN IF NOT EXISTS transfer_target_to_currency VARCHAR(3);
ALTER TABLE scheduled_transaction_splits
  ADD CONSTRAINT chk_scheduled_split_target_amount CHECK (
    transfer_target_amount IS NULL
    OR (kind = 'transfer' AND transfer_target_amount >= 0
        AND transfer_target_from_currency IS NOT NULL
        AND transfer_target_to_currency IS NOT NULL)
  );
```

Nullable with no default, so existing rows mean "none stated"; the statements
are written to the guard recipes in `docs/database-migrations.md` so the
migration replays as a no-op on `schema.sql`. The table's RLS policy is by parent and is not
touched. `ScheduledTransactionsService.update` deletes and recreates the split
rows on every save, so the form resends the figure and `createSplits` writes
it with the pair derived from the accounts; the backup column rules in
`backend/src/backup/support-backup/support-backup-rules.ts` gain the three
columns. Posting adds one row to the truth table, below the override and above
the market rate, under the same pair-and-amount test.

## 7. Surfaces (grep every consumer in the same commit)

- **Post dialog**: `SplitEditor` with `crossCurrencyTransfers`; the field
  opens on the override's figure when one applies, else it is prefilled by
  `useSplitTransferFxAutofill` for the posting date. Sends what the field
  holds, prefill included: its date is the posting date, so the prefill is
  what the posting converts to anyway. An emptied field is sent as `null`.
- **Override editor**: the same pair, but it saves only a figure the user
  typed or the override already stored (`occurrenceReceivedAmount` with
  `statedOnly`); a prefill the user left alone (`transferTargetDerived`) is
  saved as none. Saving the day's conversion would pin it for every later
  posting of the occurrence, the standing rate section 2.1 rejects.
  `rekeyOverrideSplits` keeps a stored figure when a template save re-keys
  the lines.
- **Schedule form**: unchanged under A and B (one amount per line, as today).
- **Occurrence read model**: the server-side `ResolvedScheduledOccurrence`
  carries `receivedAmount` / `receivedCurrencyCode` on its `transferLines`.
  That shape is not sent to the client: the client reads the figure and its
  pair from the override's `splits`, which `findAll` and the override routes
  return, and applies the same pair test.
- **Balance forecast**, on both sides: the server's `BalanceForecastService`
  and the client's `frontend/src/lib/forecast.ts` (`statedLineCredit`, behind
  the Bills page, the dashboard widget and the Post dialog's projected
  balance). An account that only receives a cross-currency line
  is charted by the line's stated figure when one applies. With none it
  keeps today's `crossCurrencyTransfer` gap, whose message already names the
  pair. Converting it at the latest rate instead is a separate change that
  would also cover plain scheduled transfers; it is not proposed here.
- **Budgets, AI forecast, upcoming bills, reminders, the assistant and MCP**:
  read `amount` in the schedule's currency and are unaffected. The LLM shape
  of an occurrence lists no transfer lines and converts none, so it has no
  market conversion to restate and gains no field.
- **AI action and MCP posting, auto-post cron, email receipt posting**: build
  the post DTO without inline lines, so they take the override's figure or the
  market rate through the same branch; no separate rule.
- **Delegation**: `DelegateScheduledTransferMaskInterceptor` masks a transfer
  line's target from a delegate who cannot see it, and drops the received
  figure and its pair with it, on the overrides a schedule carries too.
- **Undo**: undoing a posting removes the rows it created, so it needs no new
  comparison.

## 8. Missing data

No rate and nothing stated: the editor leaves the received field empty; the
posting is refused with `transferRateUnavailable`, which names the pair
(unchanged). A stated figure needs no rate. A stored figure that no
longer applies is not an error: the editor shows the prefill for the current
pair instead, and the read model reports `null`.

## 9. Test matrix

| Claim | Test |
|---|---|
| 001: inline figure credited, implied rate stored; a refusal writes nothing; the auto-post path credits the override's figure | `scheduled-split-received-amount.integration.spec.ts` |
| 001: precedence of inline, emptied, continuing and override figures | `scheduled-transactions.service.spec.ts` "a transfer line's received amount at posting" |
| 001: the refusals of INV-SPLITFX-001 (b), shared with a hand-entered split | `split-transfer-stated-amount.spec.ts` |
| 002: the pair is derived on the server; a figure stops applying when it moves | `scheduled-split-received-amount.spec.ts`; `scheduled-transaction-override.service.spec.ts`; the integration "pair is not the accounts' pair" case |
| 002: a request naming the pair is refused | `scheduled-transaction-override.dto.spec.ts` "received amount" |
| 003: `transferLines` carry the applicable figure or none | `scheduled-occurrence.service.spec.ts` "a transfer line's stated received amount" |
| 003: the forecast uses it and keeps the gap without one | `balance-forecast.service.spec.ts` "a line into an account in another currency" |
| 003: the delegate mask drops the figure | `delegate-scheduled-transfer-mask.interceptor.spec.ts` |
| Editors load, show and send the figure; the override editor saves no prefill | `splitSerialization.test.ts`; `PostTransactionDialog.crossCurrency.test.tsx`; `OverrideEditorDialog.crossCurrency.test.tsx` |
| 003: the client forecast charts a stated figure and withholds otherwise | `frontend/src/lib/forecast.test.ts` "a line stating what the target receives" |
| An empty string is none on both routes | `post-scheduled-transaction.dto.spec.ts`; `scheduled-transaction-override.dto.spec.ts` |

## 10. Decisions (issue #2853, 2026-12-07)

1. **Levels.** A and B, with no migration. Level C is not built.
2. **Forecast.** A stated received amount charts the receiving account; the
   gap stays otherwise.
3. **Delivery.** Everything on `claude/issue-2853`, in one PR.
