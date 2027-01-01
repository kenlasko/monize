# Budget lines that include their subcategories

Specification of issue #2910: a budget line on a category can count the
spending of every category below it, so one amount ("Gifts and Donations,
$300") tracks the four subcategories a person records the spending in.
Written from the maintainer's answers of 2026-12-07 (all five recommendations
accepted).

## 1. Goal

A category line carries `budget_categories.include_subcategories`
(`BOOLEAN NOT NULL DEFAULT false`). Off, the line counts its own category's
rows exactly as before; on, it also counts the rows of every descendant
category, at any depth, that no closer line covers (section 2).

- **Opt-in, per line.** Every existing line reads `false`, so no budget's
  figures move until a person turns the switch on.
- **A category line only.** A transfer line (`category_id IS NULL`) never
  holds `true`; the service stores `false` for it, whatever was sent.
- **Every depth.** Descendants are walked through `categories.parent_id` to
  any depth, as the transaction category filter does
  (`getAllCategoryIdsWithChildren`).

## 2. Which line a row counts on (INV-BUDGET-004)

A row (a whole transaction, a split line or an investment posting) with
category `c` counts on at most ONE line of a budget, its **owner**:

1. `c` itself, when the budget has a line on `c`;
2. otherwise the nearest ancestor `a` of `c` whose line has
   `include_subcategories = true`;
3. otherwise no line (as today).

A line on an ancestor with the switch OFF is skipped in step 2: it covers its
own category only, so a row below it keeps looking upwards.

Truth table, tree `P > C > G`, `P > D` (lines marked, `+` = switch on):

| Lines              | P's rows | C's rows | G's rows | D's rows |
|--------------------|----------|----------|----------|----------|
| P                  | P        | --       | --       | --       |
| P+                 | P        | P        | P        | P        |
| P+, C              | P        | C        | P        | P        |
| P+, C+             | P        | C        | C        | P        |
| P, C+              | P        | C        | C        | --       |
| C+ (no P line)     | --       | C        | C        | --       |

Because each row has one owner, the sum of the lines' actuals never counts a
row twice, and every budget total (expenses, income, 50/30/20 groups,
buckets, flex groups, health, velocity) stays a sum of disjoint parts.

**The owner is decided over the budget's whole set of lines**, never over the
subset a caller passes (an alert evaluating one line, the health report
passing only the expense lines). Deciding over a subset would let a parent
line take a row that a child line, absent from the subset, also counts.

## 3. Where it is computed

Once, in `queryCategorySpendingBuckets` (`backend/src/budgets/budget-spending.util.ts`),
which every budget actual already goes through (budget page, summary, alerts,
period close, trend, activity, health and bucket reports, the monthly
spending figure, the assistant's and MCP's budget status). The pure function
`budgetCategoryOwners` (`backend/src/budgets/budget-category-rollup.util.ts`)
maps each descendant category to its owning line's category; the read widens
its `category_id` filter to the owned descendants and re-keys every row to
its owner before folding. Conversion, missing rates, provisional counts,
trading charges and the pace figures are therefore the owner's, unchanged in
kind.

**A category's budget status** (`POST /budgets/category-budget-status`, read
by the transactions page and the category widget) answers a subcategory a
line includes with that line's figures, naming the line in
`lineCategoryId` / `lineCategoryName`; a category with its own line answers
with its own. **The assistant and MCP** (`getLlmBudgetStatus`) list the lines
that include their subcategories in `categoriesIncludingSubcategories`, so a
parent's figure is never read as that category's rows alone. Each summary
line carries `includeSubcategories`.

**Transfer categories.** A subcategory has its parent's type. A descendant
owned by a line on a Transfer category is read on that line's transfer basis,
and is taken off the per-account transfer lines and the
`transfersInAsIncome` sweep with it (the overlap rule,
`docs/specs/transfer-categories.md` section 6.3).

## 4. Numerical example

Gifts and Donations (`P`, line $300, switch on) with Charity, Birthdays,
Holidays and Other below it, no lines of their own. In March: Charity -$50,
Birthdays -$120, Holidays -$0, Other -$30, and a -$10 row on `P` itself.
`P`'s actual is `50 + 120 + 30 + 10 = $210`, remaining $90. With a separate
Birthdays line, `P` reads $90 and Birthdays $120; the expense total is $210
either way.

## 5. Missing data

A descendant's row with no admissible exchange rate makes its owner's figure
incomplete (`incompleteCategoryIds`, `categoryMissingPairs` name the owner),
exactly as a row of the owner's own category does. A category deleted after
the read is simply not in the tree; its rows had `category_id` set NULL by the
foreign key and count on no line.

## 6. Closed periods

A period's actuals are frozen at its close. Turning the switch on or off
changes the open period from the next read and every later period; closed
periods keep what was recorded. A transaction changed in a closed month does
recalculate that month, with the switch as it was at the close
(`docs/specs/budget-closed-period-recalculation.md`, INV-BUDGET-009).

## 7. Surfaces that create or edit the switch

- **The line form** (budget edit page, `BudgetCategoryForm`): an "Include
  subcategories" checkbox on a category line.
- **"Add category"** on the budget edit page: a category picker offering
  every category not already lined, parents included, with the same
  checkbox (`POST /budgets/:id/categories`, which the page did not offer
  before). The budget's lines are read under the budget row's lock in the
  write's own transaction, so two concurrent adds of one category cannot both
  pass the duplicate check. The line gets its row in the open period in the
  same transaction, as a transfer income line does, so the close freezes its
  actuals (`openingLineBudgeted`, shared with period creation). The open
  period is read `FOR UPDATE` (`lockOpenPeriod`), so a line added while the
  month closes lands in the period the close opened, never in the one it
  froze. The budget row is held `FOR NO KEY UPDATE`, which still queues two
  adds but not the close's foreign-key check (`FOR KEY SHARE`) when it inserts
  the next period under the period lock; `FOR UPDATE` there would deadlock.
  A close reads the budget's lines before it locks the period, so a line
  committed while the close waits is still frozen at zero for that month and
  missing from the next period's rows: an existing gap of the close, shared
  with every line added mid-period.
- **The wizard**: a parent category with analysed subcategories offers
  "Include subcategories". On, the subcategory rows fold into the parent's
  row, whose history and suggestion are the sums of the folded rows'
  (`rollups` in the analysis), and the parent's line is applied with the
  switch on.

## 8. Tests

- `budget-category-rollup.util.spec.ts`: every row of the truth table, depth
  three, a cycle in the tree, a line on a category the tree does not know.
- `budget-spending.util.spec.ts`: a descendant's rows re-keyed to the owner,
  the owner decided over the budget's whole lines when a subset is passed, an
  incomplete descendant marks the owner incomplete, a Transfer-category
  descendant read on the transfer basis and left off the per-account lines.
- Service specs: the switch stored on create, update and wizard apply, forced
  `false` on a transfer line, `addCategory`'s duplicate refusal inside its
  write's transaction.
- Frontend: the line form's checkbox, the add-category picker, the wizard's
  fold.
- `test/integration/budget-add-line-race.integration.spec.ts` (real
  PostgreSQL, VER-002): two concurrent adds of one category leave one line
  and one 400; a category line and a transfer income line added while the
  month closes both finish (no 40P01) with their row in the period the close
  opened. Holding the budget row FOR UPDATE, or reading the OPEN period once,
  fails the close cases.
- `test/integration/budget-subcategory-rollup.integration.spec.ts` (real
  PostgreSQL, VER-001): section 4's example with Charity spent through a
  split and Donation fees through an investment charge posting; Birthdays on
  its own line; a stale in-memory line with the switch off still rolls up
  (the budget's rows decide); a Transfer subcategory's legs off the
  per-account line.
