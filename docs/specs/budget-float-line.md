# Budget float line

Proposal, written 2026-12-07 from the maintainer's answers in session, built
2026-12-08 after issue #2910 (a parent category line that includes its
subcategories) merged. Section 12 records where the build departs from the
proposal.

## 1. Goal

A "flex" or "float" budget: a person budgets a set of categories and starts
each period with one unassigned amount, the **float** (for example 1,000 a
month). Spending that no budget line claims is counted against the float,
whatever category it is in, and uncategorized spending is counted there too.

- A budget has at most one **float line**: a budget line with its own amount
  and no category.
- The float line's actual is the spending in the budget's scope that no other
  line of the budget counts.
- The float line rolls over like any expense line, and the carry keeps its
  sign (an overspent float starts the next period short).
- A budget without a float line behaves exactly as today.

## 2. Product decisions

1. **Carry keeps its sign (decided).** The float line uses the line rollover
   that exists today (`rollover_type`, `rollover_cap`) under the signed rule of
   [Signed budget actuals](signed-budget-actuals.md): the next period receives
   allocation plus carry-in minus spent, positive or negative; a cap limits a
   surplus only. Rollover is off by default, as on any line, and the wizard
   pre-selects monthly for the float.
2. **Overspending a set category stays on that category (decided).** Groceries
   budgeted 500 and spent 560 shows 60 over on Groceries; the float is not
   touched. The float counts only spending no line claims.
3. **Uncategorized spending counts on the float (decided).** A row with no
   category, in a budget account, that is not a transfer and not an
   investment row, is the float's (section 3, rule 2).
4. **Subcategories follow #2910 (decided).** Whether a subcategory's spending
   is claimed by its parent's line is #2910's rule. The float claims what that
   rule leaves unclaimed and is never consulted before it.
5. **One float line per budget.** A second is refused.
6. **The float's name is fixed and translated** ("Float"), as a category line
   takes its name from its category. A person who wants another word uses the
   line's notes. (Open question F2.)
7. **Income-linked budgets.** The float's amount is stored and read the way
   every other expense line's is on that budget, so a percentage budget gives
   the float a percentage. No special case.

## 3. What the float counts

The **scope** is the scope every line of the budget already reads through
`queryCategorySpending` (`backend/src/budgets/budget-spending.util.ts`): the
period's dates, the budget's accounts less `config.excludedAccountIds`, VOID
excluded, investment-linked rows excluded
(`investmentLinkedTransactionExclusion`, `investmentLinkedSplitExclusion`),
an asset's value change excluded (`assetValueChangeExclusionSql`,
[Physical asset revaluations](physical-asset-revaluation.md)), split parents
replaced by their split lines.

Within the scope, a posting (a whole transaction, or a split line) is the
float's when all of these hold:

1. **Not a transfer.** `t.is_transfer = false` for a whole row,
   `s.transfer_account_id IS NULL` for a split line, and its category, when it
   has one, is not of type `transfer`. Moving money between accounts is not
   spending; transfers keep their own lines (issue #2141).
2. **Expense or none.** Its category is of type `expense`, or it has no
   category. A posting in an `income` category is never the float's: an
   unbudgeted salary does not offset the float.
3. **Unclaimed.** No other line of the budget counts it. Today a line claims
   exactly its own `category_id`; after #2910, a line with "include
   subcategories" also claims each descendant that has no more specific line.
   The claimed set is computed by #2910's resolver, once, and the float reads
   its complement; the float never writes its own copy of the rule.

The float's actual follows the expense-line sign rule: the negative of the
signed sum of its postings, converted per row into the budget's currency at
the row's own date (INV-FX-001, INV-FX-002), so a refund in an unbudgeted
category nets against the float and the figure can be negative.

**Uncategorized deposits.** A deposit with no category is the one place the
sign rule is in doubt: it may be the refund of an uncategorized purchase, or
an uncategorized paycheque that would cancel the whole float. Recorded
default: an uncategorized posting counts only when it is an outflow
(`amount < 0`); an uncategorized inflow is left out and the float's detail
panel counts how many were left out. (Open question F1.)

### Truth table

Budget lines: Groceries (expense), Auto (expense, #2910 "include
subcategories" on), Salary (income), Transfers to HISA (transfer line). Float
line present. HISA is excluded.

| Posting | Counted on | Float |
|---|---|---|
| Groceries -120 | Groceries | 0 |
| Groceries -560 against a 500 line | Groceries (60 over) | 0 |
| Restaurants (no line) -80 | Float | 80 |
| Restaurants (no line) refund +30 | Float | -30 |
| Auto: Parking (child of Auto, no line) -15 | Auto | 0 |
| No category, -40 | Float | 40 |
| No category, +200 (default F1) | nobody | 0 |
| Gifts received (income category, no line) +100 | nobody | 0 |
| Transfer Chequing -> HISA 500 | Transfers to HISA | 0 |
| Transfer Chequing -> Credit card 800, no category | nobody (both in the budget) | 0 |
| Transfer leg -300 holding Car payment (expense, no line) | Float (section 12) | 300 |
| Restaurants -80 in an excluded account | nobody | 0 |
| Restaurants -80, VOID | nobody | 0 |
| A split: Groceries -50, Restaurants -20 | Groceries 50 | 20 |
| Buy shares (investment row) | nobody | 0 |
| An asset's Update Value posting -5,000 in its value change category, whole or a split line | nobody, a line on that category included | 0 |
| Brokerage fee posted to Brokerage fees (expense, no line) -4.95 | Float | 4.95 |

Without a float line, every "Float" row above is counted by nobody, as today.

## 4. Invariants

New rows in `docs/system-invariants.md`, each with its matrix row in
`docs/verification-contract.md` section 3.

| ID | Statement | Mechanism |
|---|---|---|
| INV-BUDGET-005 | A posting is counted by at most one line of a budget, the float included | The float reads the complement of the claimed set that #2910's resolver returns; a PostgreSQL test sums every expense line and the float over a mixed ledger and compares it with the one total of the scope |
| INV-BUDGET-006 | A budget has at most one float line, and a float line has no category, no transfer account and is not income | A partial unique index and a CHECK on `budget_categories`; the service refuses first inside the write's transaction with a `tr(...)` message |

## 5. Data contract

`budget_categories.is_float BOOLEAN NOT NULL DEFAULT false`, with:

- `CHECK (NOT is_float OR (category_id IS NULL AND transfer_account_id IS NULL AND is_income = false AND is_transfer = false))`
- `CREATE UNIQUE INDEX uq_budget_categories_float ON budget_categories (budget_id) WHERE is_float`

Expand-only; every existing row is `false`. A migration and `database/schema.sql`
in one commit. The float line keeps every other column of a line: amount,
rollover, cap, alert percentages, flex group, 50/30/20 group, bucket, notes,
sort order. The period snapshot is the existing `budget_period_categories` row
keyed on the line, so the close and the carry need no new table.

API:

- Line reads carry `isFloat`. The line's `categoryName` is the translated
  "Float".
- `POST /budgets/:id/categories/float` adds it (`amount`, optional rollover,
  cap, alert percentages, notes). Refuses a second one.
- `PATCH` and `DELETE` on the line are the existing routes; `isFloat` cannot
  be changed on an existing line.
- `ApplyGeneratedBudgetDto` gains an optional `float` entry, written in the
  wizard's one apply transaction.
- `GET /budgets/:id/reports/float-breakdown?periodStart=` lists the float's
  actual by category (uncategorized as its own row, with the count of
  uncategorized inflows left out), so the reader can see where the float went.
  The rows sum to the float's actual through `sumMoney`.

## 6. Numerical example

Float 1,000 a month, monthly rollover, no cap.

| Month | Allocation | Carry in | Available | Spent on the float | Carry out |
|---|---:|---:|---:|---:|---:|
| January | 1,000 | 0 | 1,000 | 1,150 | -150 |
| February | 1,000 | -150 | 850 | 600 | 250 |
| March | 1,000 | 250 | 1,250 | 0 | 1,250 |

January's 1,150: Restaurants 700, Clothing 400, uncategorized outflows 80, a
Clothing refund of -30. Groceries at 560 against 500 adds nothing to it.

With a cap of 200, February carries 200 into March, and January still carries
-150 (a cap limits a surplus only).

## 7. Missing-data policy

| Missing | Answer |
|---|---|
| A rate for a float posting | The float's figure is the known subtotal, the line is reported incomplete with the pair named, as every line is (`categoryMissingPairs` keyed on the float line) |
| No float line | Nothing is counted; no surface mentions a float |
| #2910's resolver not merged | The float is not built (section 3, rule 3); nothing ships against the pre-#2910 rule |

## 8. Surfaces

Every surface that reads a line reads the float as a line, with its `isFloat`
flag; none recomputes it.

- Budget summary and category list: the float row, its progress bar, carry
  and a link to the breakdown. `totalBudgeted` and `totalSpent` include it.
  This changes those totals for a budget that adds a float (the float's
  spending was counted nowhere before), which is the point.
- Alerts: the line's warn and critical percentages and the projected-overspend
  alert apply to the float.
- Period close and rollover: the existing line close.
- Trends, health score, velocity, 50/30/20 and bucket totals: as a line.
- AI assistant and MCP `get_budget_status`: the float line with `isFloat`, in
  the same commit for both adapters and the MCP output schema.
- Monthly summary email: as a line, under its translated name.
- Wizard Configure step: "Add a float", amount and rollover (monthly
  pre-selected). The suggested amount is the mean monthly spending over the
  analysis window in the expense categories left unselected plus uncategorized
  outflows.
- Edit page: add, edit or remove the float.
- `website/docs/budgets.md`: a "Float" section and its screenshot.

## 9. Test matrix

| Subject | Kind | Cases |
|---|---|---|
| Float attribution | unit + PG integration | every row of the section 3 truth table; a split across a lined and an unlined category; INV-BUDGET-005 sum over a mixed ledger; with #2910 on and off for the parent line |
| Signs | unit | a refund in an unlined category; a negative float; F1's uncategorized inflow left out and counted |
| FX | PG integration | a foreign-currency unlined posting converts at its own date; a missing rate leaves the float incomplete with the pair named |
| Constraint and refusals | unit + PG integration | a second float refused inside the transaction, nothing written; the CHECK holds; `isFloat` not patchable |
| Rollover | unit + PG integration | section 6 across three closes, with and without the cap |
| Breakdown | unit | rows sum to the float's actual; uncategorized row and inflow count |
| LLM shape | unit | `isFloat` in both adapters and the MCP schema |
| Frontend | vitest | wizard float entry and payload; edit page add and remove; float row and breakdown render server figures only |
| Without a float | existing suites | every existing budget figure unchanged |

## 10. Out of scope

- More than one float per budget, or a float per bucket.
- Moving an overage from a set category into the float (decision 2).
- A transactions-list filter "spending not in this budget's categories"; the
  summary's float breakdown answers where the float went. (Built later as the
  breakdown's drill-down, issue #2922; section 12.)

## 11. Open questions

| # | Question | Recorded default |
|---|---|---|
| F1 | Does an uncategorized deposit reduce the float (it may be a refund) or is it left out (it may be income)? | Left out, and counted in the breakdown |
| F2 | Should a person be able to rename the float line? | No; fixed translated "Float", notes for anything else |
| F3 | Should an outgoing transfer to an excluded account with no transfer line count on the float? | No; transfers are never spending here (section 3, rule 1) |

## 12. As built

- **Invariant numbers.** #2910 took INV-BUDGET-004 for its own rule (a row
  counts on one line), so the float's two rows are INV-BUDGET-005 and
  INV-BUDGET-006.
- **The breakdown rides on the summary.** There is no
  `GET /budgets/:id/reports/float-breakdown` route; the summary's float row
  carries `floatBreakdown` (per category, uncategorized as `categoryId: null`)
  and `floatSkippedInflows`, read in the same actuals pass as the float's
  figure, so the two cannot disagree. The assistant's `get_budget_status`
  returns a `floatLine` (name, budgeted, spent, the inflows left out, at most
  ten breakdown rows); the MCP output schema is open and needed no change.
- **Investment charge postings.** A commission posted to an expense category
  no line claims is the float's, as it would be a line's
  (`investmentCategoryPostingsSql`). Buying and selling shares is not.
- **The add route takes the amount, rollover, cap, alert percentages and
  notes.** The wizard sends its own thresholds with the float, as it sets them
  on every line. Flex group and bucket are set afterwards through the line's
  existing PATCH route; the float is refused as income there.
- **An unknown part of the breakdown stays unknown.** A category with a row
  that had no rate keeps its breakdown row with `spent: null`, its known part
  and the missing pairs, whatever that known part is, and sorts last; the
  dashboard and the assistant show it as unknown, never as its known part.
- **The float is named in the reader's language on every surface.** Each shape
  that carries a line's name (the summary, the dashboard widget's lines, the
  health score's) flags the float with `isFloat`, and the client replaces the
  server's English name.
- **A transfer leg with an Expense category is counted where a line would
  count it.** A category line counts every posting in its category, transfer
  legs included, so the float counts a transfer leg holding an unclaimed
  Expense category; otherwise adding a line on that category would change the
  budget's total. An uncategorized transfer is still nobody's (F3), and a
  Transfer category's legs are still never the float's (rule 1).
- **Seasonal patterns and the per-category trend leave the float out.** Both
  are keyed on a category's history, and the float has none of its own; the
  budget-level trend, the health score and the close include it.
- **The transactions page names the float (issue #2922).** The per-category
  budget status (`POST /budgets/category-budget-status`) answers an Expense
  category no line of the newest active budget claims with the float line's
  figures, `isFloat: true` and `lineCategoryId: null`; the register's dot and
  the category widget say "counted in Float" under the translated name. An
  income line's category, an unlined Income or Transfer category and a budget
  without a float answer nothing, as before.
- **A breakdown row opens exactly what it counted (issue #2922).** The
  register, its running balance, its CSV export, its monthly totals and a
  select-all bulk command take `floatBudgetId` and `floatCategoryId` (a
  category id or `uncategorized`; absent for the whole float) and apply
  `floatRegisterPostingSql` (`backend/src/budgets/budget-float-register.ts`):
  the float's own fragments and claimed set (`floatClaimedCategoryIds`), at
  posting grain, so a split is listed with only the lines the float counted.
  The category is matched exactly, never widened to its subcategories (each
  has its own breakdown row), and the filter reads the owner's own ledger, as
  the budget does. Investment charge postings count on the float but are not
  register rows, so a row such as Brokerage fees lists nothing for them; nor
  is a row in an investment brokerage account, which no register view lists
  (`brokerageExclusionForEntity`), though the float counts one. A
  budget that is not the caller's, or has no float, is refused (404). An
  acting delegate may use the filter only when the owner shared the Budgets
  section; otherwise it is refused (403) before the budget is read, since the
  register's routes allow delegates and the section guard covers only the
  budget routes. The
  register shows the filter as a banner with its own Clear. A bulk
  recategorization under it rewrites only the split lines the float counts
  (`floatFilter`, in either selection mode), and the edit form never opens on
  a split drawn with only those lines.
- **The wizard suggests the float's amount (issue #2922).** The analysis
  returns `uncategorizedOutflows`, the monthly outflows with no category read
  as the float reads them (not a transfer, not an investment's cash row, not
  VOID, outflows only, F1). The Configure step's suggestion
  (`suggestedFloatAmount`, `frontend/src/components/budgets/utils/wizard-float.ts`)
  is the mean of each Expense category no selected line claims, net of its
  refunds (`netAverage`, outflows less inflows month by month, as the float
  nets them; a selected roll-up claims its analysed subcategories), plus that
  history's mean, never below zero, as a
  percentage of the base income on an income-linked budget. Switching the
  float on starts it there, and a "Use suggestion" button offers it again
  once the amount or the selection changes. A skipped analysis suggests
  nothing. Like every figure of the analysis, the history is summed in each
  row's own currency, unconverted.
