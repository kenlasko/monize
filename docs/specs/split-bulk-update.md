# Split transactions in bulk update and `manage_transactions`

Shipped and kept as the specification: split transactions can be updated
through the Transactions page bulk update tool and through the
`manage_transactions` AI tool (AI Assistant and MCP, which share
`backend/src/transactions/transaction-tool-prep.service.ts`). The invariants
and truth tables below are the ones the code cites by name.

## Selection from an Income vs Expenses bar

The clicked bar supplies the posting side to the register. A category change from
that view applies to the matching postings of the chosen rows, including when
the reader selects all pages. Narrowing the register or deselecting a parent
narrows the write. A missing category takes its side from the sign. A classified
refund or reversal retains the side of its category.

| Starting postings | Income selection | Expense selection |
| --- | --- | --- |
| Salary +40, reversal −7, purchase −30, refund +9, uncategorized +5 and −8 | +40, −7, +5 = 38 | −30, +9, −8 = −29 (bar 29) |
| One split parent with uncategorized +5 and −8 | Set the category on +5 only | Set the category on −8 only |
| Two +5 lines and a −8 line, search matches one +5 | Set the category on the matching +5 only | No matching payment |

The chart, the register and a bulk category write share the report-side posting
rule. The write uses the register listing query to select the owned transaction
and split IDs after applying every active filter, validates that selection under
the batch's existing write locks before changing any category, and reuses the
bulk update path for category fit, reconciled rows, audit history and the split
parent's amount. It shipped in e1215f53b through PR #2569 (merge cb6767e51); the
short plan that described it is retired into this section.

Verify both selection modes on PostgreSQL by reading stored categories and split
parent amounts after the write: the category of every split line, including its
hidden siblings and postings outside the date or search filter. Reconcile the two
clicked bars of the first case with their posting IDs, the register totals and
pagination, and check that deselection and a change of report side narrow the
write. A category-only edit keeps amounts and balances intact. The ordinary
category-type filter still yields +33 and −21 in the first case.
[Maintainer decision](https://github.com/kenlasko/monize/discussions/2498#discussioncomment-19978570)

## Product decisions

1. **Bulk category = recategorize matching lines.** When a bulk update sets a
   category and the selection includes split parents: in filter mode with real
   category UUIDs in `filters.categoryIds`, only split lines whose category is
   in that (descendant-expanded) set change; otherwise (ids mode, or no category
   filter) all category-kind lines change. Transfer-kind and investment-kind
   lines are never touched. The parent stays a split; its amount is unchanged,
   so no balance is affected. Split parents are no longer dropped from the
   batch: parent-level fields (payee, description, status) apply to them in
   the same run.
2. **AI category or amount changes on an existing split require the full
   `splits` array.** Providing `splits` replaces the whole set, validated
   against the effective post-edit amount. Non-category parent fields (payee,
   date, description) update without `splits`. A `categoryName` or `amount`
   change without `splits` on an existing split is refused at preview time with
   an actionable message telling the model to read the current lines and resend
   the complete set.
3. **Clearing the category in bulk (`categoryId: null`) treats split lines
   uniformly**: matching category-kind lines get a NULL category (the schema
   permits it; `ON DELETE SET NULL` already produces such rows).
4. **Bulk tags go where the register drew the split** (issue #3031). Under a
   filter that draws a split by its lines (a category, tag or income/expense
   filter, a search, the uncategorized pseudo-id, with or without a range),
   the tag set replaces the tags of the category lines the register showed,
   the same lines a recategorization through that view rewrites
   (`resolveLineRestriction`), and the parent keeps its own tags. With no such
   filter, when none of the parent's category lines is shown (the Transfers
   filter, an `is:transfer` search), or when a tag filter listed the parent by
   a tag it carries itself, the parent takes the tags as before.
   Undo restores each line's recorded tags (`splits: [{ id, tagIds }]`) and
   leaves the line's category alone unless the run recorded one.

## Invariants

| # | Invariant |
|---|---|
| I1 | A split parent always has `is_split = true`, `category_id IS NULL`, and `amount = SUM(splits.amount)` at 4dp (`backend/src/common/split-amount.util.ts`). No bulk or AI path changes the parent's amount or category without a full split-set replacement validated against the effective amount. |
| I2 | Bulk recategorization writes only `transaction_splits` rows with `kind = 'category'`. Transfer and investment lines are never written. |
| I3 | Every write to `transaction_splits` is scoped via a join back to `transactions` with `t.user_id = :userId` (the table has no `user_id`; RLS is indirect). |
| I4 | Recategorization changes no amounts, therefore no account balance, no transfer counterpart, and no net-worth snapshot. |
| I5 | `updated` counts only parents that received at least one write; a parent that received nothing is `skipped` with a translated reason. Split lines changed is a sibling count (`splitLinesUpdated`), never folded into `updated`. |
| I6 | Split-line writers serialize on the parent row lock (`lockTransactionRows` in `backend/src/common/db/locks.ts`), the same lock `updateSplits` and `addSplit` take. |
| I7 | An AI/MCP update that would break I1 is refused at preview time, before a descriptor is signed; confirm-time still re-validates under the lock. |

## Truth table A — bulk update, selection includes split parent P

`F` = the category filter ACTIVE in the UI when the update was issued, after
stripping the `"uncategorized"` / `"transfer"` pseudo-ids and expanding
descendants (same expansion the selection uses). The client carries it on the
command as `categoryFilterIds` in BOTH selection modes — the restriction keys
off the filter itself, never off the selection mode, because hand-picked rows
arrive as mode `ids` and must still honor the filter the user was looking
through. Filter-mode `filters.categoryIds` remains a fallback source for
payloads without the field. The active search rides along the same way as `searchFilter`
(filter mode falls back to `filters.search`): a positive `is:transfer` term,
like the Transfers filter, means a split was listed by its transfer line
alone, so none of its category lines is recategorized. A command that acts on the whole transaction -- a delete, or a
parent field such as the payee, date or status -- reaches the whole split
through the Transfers filter or `is:transfer`, as it does through a real
category filter, category lines included (INV-REPORT-006).

Bulk recategorization reads the matching split lines before updating any
parent fields or tags. A command that also edits a searched description uses
the same lines the register showed before the edit.

| dto sets | Active filter | Lines changed | Result for P |
|---|---|---|---|
| `categoryId=X` only | F empty (no category filter) | all category-kind lines → X | updated; lines counted in `splitLinesUpdated` |
| `categoryId=X` only | F non-empty (either selection mode) | lines with category in F → X | updated if at least one line changed, else skipped with reason |
| `categoryId=X` only, P has only transfer/investment lines | any | none | skipped with reason |
| `categoryId=X` only | the Transfers filter (with no real category) or an `is:transfer` search term (INV-REPORT-006) | none: P was listed by its transfer line | skipped with reason |
| `categoryId=X` only | a tag filter (`tagFilterIds`) or a search (`searchFilter`), with or without a range (INV-REPORT-006) | P's category lines the register showed: every line where P carries a selected tag, else the lines that do; the lines the search matched at split grain; each in the range when one is active | as the F row; a line the register hid keeps its category |
| `categoryId=X` only | the `uncategorized` pseudo-id in the filter (either selection mode, with or without a range; INV-REPORT-006) | P's lines with no category, plus its lines with category in F, each in the range when one is active: the lines the register listed | as the F row; a categorized line the register hid keeps its category. A select-all reaches P only through a real category in F (the uncategorized arm takes whole rows, INV-REGISTER-002) |
| `categoryId=X` only | F non-empty (or a tag filter, `tagFilterIds`) with an amount range (`amountFilterFrom` / `amountFilterTo` / `amountFilterDirection`, or the filter's own range) | lines with category in F whose own amount is in the range | as the F row; a line the register hid is never rewritten |
| `categoryId=X` plus any parent field | any | as above | always updated (parent fields applied); no skip reason |
| `tagIds` | a filter that draws P by its lines (any row above but the first) | the shown category lines' tags replaced; P's own tags unchanged (decision 4) | updated |
| `tagIds` | no line filter, or none of P's category lines shown | none; P's tags replaced | updated |
| parent fields only, no `categoryId` | any | none | unchanged from previous behavior |
| `categoryId=null` | any | matching lines → NULL | uniform treatment (decision 3) |

Numerical example: parent −100.00 with lines Groceries −60.00 (category),
Household −25.00 (category), transfer −15.00. Bulk set category = Dining:

- ids mode: both category lines become Dining; the transfer line is untouched;
  the parent amount stays −100.00; `updated += 1`, `splitLinesUpdated += 2`.
- filter mode with `categoryIds = [Groceries]`: only the −60.00 line changes;
  `splitLinesUpdated += 1`.
- filter mode with `categoryIds = [Utilities]`, P selected via search: no line
  matches, so P is skipped with a reason — unless the same run also sets a
  parent field such as `status`, in which case P is updated.

## Truth table B — `TransactionsService.previewUpdate` on target T

| T | Input | Outcome |
|---|---|---|
| non-split, non-transfer | any valid | unchanged |
| transfer | any | unchanged: `errors.transactions.cannotEditTransfer` |
| split | `splits` provided (with or without other fields, including `amount`) | OK; splits validated against the effective amount by `resolveSplits` |
| split | payee / date / description only | OK — parent-field edit; lines untouched |
| split | `categoryId` set, no `splits` | BadRequest `errors.transactions.splitCategoryNeedsSplits` |
| split | `amount` set, no `splits` | BadRequest `errors.transactions.splitAmountNeedsSplits` |
| split | no fields | unchanged: `errors.transactions.noUpdateFields` |

## Known limitations

- Bulk parent-field edits (and AI parent-only edits) do not re-sync a
  split-transfer counterpart leg's payee or date; counterpart rows are rebuilt
  only when a full split set is resent. This predates this feature and is
  deliberately unchanged here.
- Bulk delete does not restore `transaction_splits` rows on undo (pre-existing
  gap in `backend/src/action-history/action-history.service.ts`); this feature
  does not change bulk-delete undo.

## Future work

- `splitId`-targeted AI line edits: read rows from
  `TransactionsService.getLlmTransactionRows` already expose one row per split
  line carrying the parent `id` plus `splitId`, but the write tools deliberately
  accept only a full `splits` replacement. A targeted single-line edit would
  need its own schema and preview shape.
