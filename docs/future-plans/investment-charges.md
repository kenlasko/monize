# Plan: investment charges

Executes [`docs/specs/investment-charges.md`](../specs/investment-charges.md);
read the spec first, it is canonical. Where a sub-issue and the spec disagree,
the spec wins and the disagreement is reported. This plan says what to edit,
what to run and what to observe. The task list is
[`investment-charges-tasks.md`](./investment-charges-tasks.md).

Status: **mostly built.** Phases 2 to 8 and 10 are merged (#2656 to #2662,
#2916), and phase 9 is built (PR #2690). Remaining: phase 1's confirmation of
spec section 17 by the maintainer; phase 4's drill-down from a posting to its
investment transaction (the backend sends `investmentTransactionId`, nothing
on the client opens it yet); phase 10's end-to-end gaps (the phase 9
preference and a scheduled trade's lines); the per-rule counts of the data
migration from a real database; and retiring this plan into the spec, which
is already canonical. The task list has each.

One phase per sub-issue of #2481, in order. Each phase is one pull request and
leaves `main` releasable: a phase that changes what a writer stores ships the
readers of it in the same pull request.

## Assumptions (verified against the tree, 2026-12-01)

- `investment_transactions` has one `commission NUMERIC(24,8)` and no
  constraint on it. Nothing on the row records which writer produced it. Two
  foreign keys point at the table: its own `linked_transaction_id` and
  `email_receipts.investment_transaction_id`.
- `backend/src/securities/investment-amount.util.ts` is the one place a total
  is derived from a price or a price from a total (`deriveInvestmentTotal`,
  `derivePriceFromTotal`, `resolveInvestmentAmounts`). For DIVIDEND, INTEREST,
  CAPITAL_GAIN and RETURN_OF_CAPITAL it ignores the commission; for REINVEST
  it answers 0.
- `computeInvestmentCashImpact` and `investmentSplitCashAmount`
  (`backend/src/securities/cash-impact.util.ts`) give the cash side, and the
  embedded split line's amount is validated against the second.
- `acquisitionCost`, `reinvestedIncomeAmount`, `investmentIncomeAmount` and
  `incomeKind` (`backend/src/securities/investment-replay.util.ts`) are what
  every basis and income reader goes through. `incomeKind` is non-null for
  exactly the actions that take an income category.
- `InvestmentTransactionsService.update` compares each field by value against
  the stored row and re-derives the total from the stored price when the
  commission changed.
- The generated cash row has no category in the native writer
  (`computeCashLeg`), and has one in the Money and KMyMoney writers
  (`backend/src/import/mny/writers/write-investments.ts`, `fitMnyCategory`).
- The KMyMoney mapper (`backend/src/import/kmy/map/kmy-trade-amounts.ts`)
  stores a dividend's gross as the total, sums every expense split into the
  commission and writes the net as the cash row.
- The email reader (`backend/src/email-receipts/parsing/parse-trade.ts`,
  `tradeExecutedTotalUnits`) takes the commission off a dividend's total. The
  QIF processor and the Money mapper add it when the file carries no amount.
- Ledger category reports exclude a linked cash row through
  `backend/src/common/investment-filter.util.ts`. The consumers that select by
  category id (`queryCategorySpendingBuckets`, `CategoryDetailService`,
  grouped totals, insights) apply no exclusion.
- The category type is `categories.category_type`. The database refuses only a
  Transfer category on a category row (`assert_category_fits_category_row`);
  nothing checks income against expense. `categories_sync_type` refuses a
  change to Transfer while `category_held_by_category_row` is true.
- `loan_fees` is the pattern for a user-owned child table that holds a
  category: the `direct_tables` entry, `category_held_by_category_row`,
  `CATEGORY_REFERENCES`, `ACCOUNT_REFERENCES`, the backup export query, the
  restore plan, references and wipe, the support-backup rules, integrity and
  scope, `runOwnedDataDeletes` and `DEMO_CLEAR_TABLES`.
- The form (`frontend/src/components/investments/InvestmentTransactionForm.tsx`)
  shows the commission field only for BUY, SELL and REINVEST, and puts the
  remainder of a typed price and a typed total into the commission
  (`handleTotalAmountChange`, `commissionFromTotal`).
- A new invariant ID needs a row in `docs/verification-contract.md`;
  `backend/src/common/invariant-catalog-parity.spec.ts` holds the two in step
  and `npm run test:changed` does not select it.

## Phase 1: specification and plan (#2655)

- `docs/specs/investment-charges.md`, this plan and its task list.
- INV-CHARGE-001 to INV-CHARGE-006 in `docs/system-invariants.md`, status
  `unenforced`, with their rows in `docs/verification-contract.md`.
- `docs/financial-semantics.md` section 6, "Charge lines and income
  categories".
- Run: `node scripts/check-docs-manifests.mjs` from the repository root; in
  `backend/`, `npm run test:changed` and
  `npm run test:unit -- invariant-catalog-parity`.

## Phase 2: schema and core write paths (#2656)

- Migration `*_investment_charges.sql` with `database/schema.sql`:
  `investment_transaction_charges`, `investment_transactions.income_category_id`,
  the RLS policy and enable, the indexes, the `updated_at` trigger, the
  function of the deferred `investment_commission_is_charge_sum` check with
  `investment_action_takes_charges` (its two triggers are installed by a later
  release, spec 2.3, and by the integration harness until then),
  `assert_category_has_type` and its triggers, the two
  `category_held_as_investment_*` functions and their use in
  `categories_sync_type`, and the data migration of spec sections 11.2 and
  11.3 with the split-line half of 11.5.
  The schedule tables of spec 2.4 belong to phase 6.
- `backend/src/securities/entities/investment-transaction-charge.entity.ts`;
  the charges DTO in `backend/src/securities/dto/`; `charges`,
  `incomeCategoryId` and `grossAmount` on the create, update and response
  shapes.
- `backend/src/securities/investment-charges.util.ts`: `actionTakesChargeLines`,
  `actionTakesIncomeCategory`, the legacy `commission` resolution of spec 7.2
  and the refusals of 7.3, pure functions.
- `investment-amount.util.ts` and `cash-impact.util.ts`: the cash
  distributions join the disposal branch (spec 5.1); the update table of 5.2
  in `InvestmentTransactionsService.update`.
- `investment-replay.util.ts`: `investmentIncomeAmount` answers the gross and
  the new `investmentIncomeReceived` the net; every reader of spec 5.3 moves
  to the one it needs in this pull request, the raw-SQL income sums included.
- `backend/src/categories/category-fit.ts`: the `investmentCharge` and
  `investmentIncome` holders and the constant of spec section 8; the refusal
  mapping in `backend/src/common/db/category-fit-refusal.ts`.
- Undo (`ALLOWED_COLUMNS`, the snapshot and the re-insert in
  `backend/src/action-history/action-history.service.ts`), backup export,
  restore, support backup, account, category and user references, demo reset.
- English catalog entries for the refusals, `npm run i18n:pseudo`.
- Run: the three lint and typecheck commands, `npm run test:changed`,
  `npm run migration:lint:test && npm run migration:lint`,
  `scripts/verify-schema.sh`, `node scripts/check-migration-prefixes.mjs`,
  `npm run build && npm run test:integration`.
- Report in the pull request: the count of rows under each rule of spec 11.2
  and 11.4, and the measured cost of the deferred trigger on a large import.

## Phase 3: category reports and budgets (#2657)

- `backend/src/common/investment-category-postings.ts`:
  `investmentCategoryPostingsSql` (spec section 9).
- A migration that moves an Income category from the linked cash row of an
  income action to `income_category_id` (spec 11.4), in the same pull request
  as the query that reads the column, and as a `LEGACY_NORMALIZATIONS` entry
  for a restore of an older backup.
- Every consumer of spec 9.4 unions it, and the consumers that select by
  category id gain the linkage exclusion. Grep every reader first; the list in
  the spec is the starting point, not the proof.
- `tradingCharges` on each category figure and its LLM shape (spec section
  10).
- A posting in a drill-down names its investment transaction
  (`investmentTransactionId`); opening it moved to phase 4, which builds the
  editor a deep link can open (agreed on #2657).
- The source scan of spec 9.3, beside
  `backend/src/common/investment-filter.guard.spec.ts`.
- Run: as phase 2 without the migration checks, plus
  `npm run test:integration -- report-investment-cash`.

## Phase 4: transaction form and register (#2658)

- `frontend/src/types/investment.ts`, `frontend/src/lib/investments.ts`: the
  new fields.
- A charge-line editor component used by the form, the embedded split line
  (phase 5) and the schedule form (phase 6); the income category picker, with
  options narrowed by `isIncomeCategory` and `isExpenseCategory`
  (`frontend/src/lib/category-type.ts`).
- `InvestmentTransactionForm.tsx`: the editor on every line action, the
  remainder line of spec 5.2 in place of `commissionFromTotal`, gross and net
  for a cash distribution, the review note of spec 11.3.
- The brokerage register, both styles: charges total, income category, the
  review marker, the `needsChargeReview` filter and the notice.
- The disclosures of spec section 10 on the investment and category report
  components.
- A posting's drill-down opens its investment transaction (spec 9.4), moved
  here from phase 3: a deep link into the investment editor.
- Run: `npm run lint && npm run type-check && npm run i18n:check`,
  `npm run test:changed`, `npm run build`; grep `e2e/` for
  `Commission / Fees`.

## Phase 5: investment lines inside split transactions (#2659)

- `InvestmentSplitDto` and `createEmbeddedForSplit`: `charges`,
  `incomeCategoryId`, the legacy rule; the split amount check against the cash
  effect of spec section 4.
- `frontend/src/components/transactions/InvestmentSplitFields.tsx` and
  `frontend/src/components/transactions/split-rows.ts`.
- Run: both layers' checks; `npm run test:integration`.

## Phase 6: scheduled trades (#2660)

- Migration and schema: `scheduled_investment_charges`, the two
  `investment_income_category_id` columns, their category triggers, and the
  data migration of spec 11.5.
- `ScheduledTransactionsService` create, update and `postInvestment`;
  `ScheduledOccurrenceService` and `ScheduledEffectiveAmountService` read the
  template's lines so the projection is what the posting writes.
- `ScheduledTransactionForm.tsx`, `PostTransactionDialog.tsx`,
  `OverrideEditorDialog.tsx`: the editor on the template, read-only lines in
  the two dialogs. A scheduled split's investment line takes phase 5's split
  line editor in the schedule form.
- Run: as phase 2.

## Phase 7: imports (#2661)

- QIF and CSV (`backend/src/import/import-investment-processor.service.ts`,
  `backend/src/import/csv-parser.ts`): one FEE line from the commission, an
  optional CSV tax column, a distribution's total as the net; a file with no
  amount derives `q * p - c` for a distribution, not `q * p + c`.
- Money (`backend/src/import/mny/map/map-investments.ts`): the same
  derivation; the row's income category onto the investment row; no category
  on the cash row.
- KMyMoney (`kmy-trade-amounts.ts`, `kmy-map-investments.ts`): one line per
  expense split with its category, the first income split's category as the
  income category, the total as the net.
- `backend/src/import/mny/writers/write-investments.ts`: writes the lines and
  the income category; no category on a linked cash row.
- The import summary lists what the model could not hold.
- `docs/import-csv-investment-spec.md`, `docs/import-ms-money.md` and the
  KMyMoney import documents follow in the same pull request.
- Run: both layers' checks; the import unit specs.

## Phase 8: assistant, MCP and email receipts (#2662)

- The shared tool logic on the domain service, both adapters wired in the
  same pull request (`docs/backend/ai-and-payees.md`, `docs/backend/mcp.md`):
  `charges` and `incomeCategoryId` on create, update and bulk create; the
  preview through the commit's resolver.
- `TransactionConfirmationCard.tsx` and `TradeProposalView.tsx` show each
  line.
- Email: the profile's commission becomes one FEE line; a dividend's total
  stays the net; `tradeCardAmounts` and the schedule match keep their rules.
- Run: both layers' checks.

## Phase 9: description as cash payee preference (#2663)

- A user preference (migration, entity, DTO, settings UI), read by
  `formatInvestmentCashPayeeName`'s callers (spec section 14).
- Run: both layers' checks, the migration checks.

## Phase 10: end-to-end tests, user documentation and translations (#2664)

- A Playwright spec for the dividend of spec 6.3 through the form, the
  register, a category report and a budget; the screenshot specs under
  `e2e/docs-screenshots/` that fill the commission field.
- `website/docs/investments.md`, `website/docs/importing-transactions.md`,
  `website/docs/importing-from-kmymoney.md`,
  `website/docs/importing-from-quicken.md`,
  `website/docs/bills-and-deposits.md` and `website/docs/email-receipts.md`,
  with their screenshots.
- Every locale translated, as the final commit.
- Move INV-CHARGE-001 to INV-CHARGE-006 to the status the code earned and
  mark the met cells of the verification matrix.
- Retire this plan into the spec the way a built plan is retired.

## What should be observed

- The dividend of spec 6.3 entered in the form deposits 7.50, shows 10.00 in
  the Dividend Income report, 10.00 under its income category in Income by
  Source and 2.50 of expenses across its tax categories; the cash account's
  balance moved by 7.50.
- The BUY and SELL of spec 6.1 and 6.2 report a realized gain of 174.75 before
  and after their lines are categorized, and 25.25 of category expenses with
  the note that it is also inside the gain.
- A budget line on a tax category counts the dividend's tax once, and no
  linked cash row in any category figure.
- An update that sends `commission: 25.00` to the three-line BUY answers 400
  with the message that names the three lines, and the row is unchanged.
- After the migration on a copy of a real database, every account balance is
  identical, every row of a line action has `commission` equal to the sum of
  its lines, and the review list holds exactly the rows spec 11.3 describes.
