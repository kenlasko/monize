# Tasks: investment charges

Plan: [`investment-charges.md`](./investment-charges.md). Spec:
[`docs/specs/investment-charges.md`](../specs/investment-charges.md).

Phase 1, specification and plan (#2655)

- [x] Spec, plan and this task list.
- [x] INV-CHARGE-001 to INV-CHARGE-006, `unenforced`, with their verification-matrix rows.
- [x] `docs/financial-semantics.md` section 6, "Charge lines and income categories".
- [ ] The maintainer confirms or changes the choices of spec section 17.

Phase 2, schema and core write paths (#2656)

- [x] Migration and `database/schema.sql`: the lines table, `income_category_id`, RLS, the function of the `commission` sum check (its triggers wait for a later release, below), the category type triggers and the type-change refusals.
- [x] Data migration of spec 11.2 and 11.3, with the split-line half of 11.5. The cash-row category move of 11.4 is phase 3's. The per-rule counts from a database with real history are still to be reported: the phase was built without access to one, and its pull request carries the query that counts them.
- [x] Entity, DTOs and response fields (`charges`, `incomeCategoryId`, `grossAmount`).
- [x] `actionTakesChargeLines`, `actionTakesIncomeCategory`, the legacy `commission` rule and the refusals.
- [x] Cash distributions net of charges in the amount and cash-impact functions; the update table of spec 5.2.
- [x] Income readers split into gross and net (spec 5.3), every consumer moved in the same pull request.
- [x] The fit helper's two holders and the constant checked against the schema.
- [x] Undo, backup, restore, support backup, references, demo reset.
- [x] PG integration cases for the examples of spec section 6 and the refusal matrix.

Phase 3, category reports and budgets (#2657)

- [x] `investmentCategoryPostingsSql`.
- [x] The migration of spec 11.4 (an Income category moves from an income action's cash row to `income_category_id`), with its `LEGACY_NORMALIZATIONS` entry, in the pull request that ships the query. The Money and KMyMoney writer calls the same function after it writes; from phase 7 it writes the column itself, and the call only moves what an import of an earlier release left.
- [x] Decide what deleting a category does to a charge line or a distribution that holds it, before those categories feed reports. Decided on #2657 (spec section 8): a plain delete clears the reference; a delete or reassign with a target moves the lines to an Expense target and the distributions to an Income one, refuses a target of the other type before anything moves, records them for undo and redo, and the delete dialog counts them.
- [x] Every consumer of spec 9.4 unions it; the category-keyed consumers gain the linkage exclusion.
- [x] `tradingCharges` on category figures and their LLM shapes: Spending by Category, the Monthly Category Breakdown, Income vs Expenses, Cash Flow, the category page's summary and each budget line, named by generate_report and get_budget_status. The MCP generate_report description says it too, its tools/list budget raised by 40 bytes as agreed on #2657.
- [x] A posting's drill-down opens its investment transaction: moved to phase 4 (#2658), agreed on #2657, because the client has no route that opens an investment transaction until that phase's editor. The category page's largest row and the custom report's rows already name the investment transaction (`investmentTransactionId`).
- [x] The source scan and the nothing-twice integration fixture.
- [x] The investment report's Commissions column and the security detail's Fees row read Fees and taxes (spec section 13). Reported on #2657: the issue asks for fees and taxes as separate figures and for charges and income by category in the investment reports; the spec asks only for the relabel, and the spec was followed (confirmed by the maintainer). The register's category filters, its Uncategorized view and exports, which the issue lists, are not consumers by spec 9.4, also confirmed.

Phase 4, transaction form and register (#2658)

- [x] Charge-line editor and income category picker.
- [x] Form: the remainder line, gross and net for a distribution, the review note.
- [x] Register: charges, income category, the review marker, filter and notice.
- [x] Disclosures of spec section 10 on the report components, built in #2916: `TradingChargesNote` on every category surface and `InvestmentGainNote` on every gain surface (`frontend/src/components/reports/TradingChargesNote.tsx`).
- [ ] A posting's drill-down opens its investment transaction (spec 9.4), moved from phase 3: the category page's largest row and the custom report's rows carry `investmentTransactionId`; a deep link into the investment editor opens it. Still open: the backend sends the field (`category-detail.service.ts`, `reports.service.ts`), but no client component reads it.

Phase 5, investment lines inside split transactions (#2659)

- [x] `InvestmentSplitDto` and `createEmbeddedForSplit` carry lines and the income category. The lines ride on `TransactionInvestmentSplitDto`, a subclass the transaction split uses: the scheduled DTOs share `InvestmentSplitDto` and would drop what they cannot store until phase 6.
- [x] The split line editor on the client: the phase 4 editor, stacked, with the income category picker; the scheduled surfaces keep the one commission field until phase 6.

Phase 6, scheduled trades (#2660)

- [x] Migration and schema for the template lines and income categories; the data migration of spec 11.5 for a single schedule (the split-line half shipped with phase 2).
- [x] Create, update, posting and projection read the template's lines.
- [x] Schedule form, Post dialog and override dialog.
- [x] A scheduled split's investment line states its lines and income category through `TransactionInvestmentSplitDto`, carried across a save by the split it continues; posting states them through `createEmbeddedForSplit`. The Post dialog's and an override's lines state a commission alone, judged against the template (`scheduled-split-investment-charges.ts`); override JSON stores no `investment.charges`, departing from spec 2.4 until the maintainer confirms it; a save renames the override lines naming the split rows it rewrote.

Phase 7, imports (#2661)

- [x] QIF and CSV: one FEE line, the optional CSV tax column, a distribution's total as the net.
- [x] Money: the same derivation, the income category on the investment row.
- [x] KMyMoney: one line per expense split with its category, the income category.
- [x] No category on a linked cash row; the summary lists what could not be held.
- [x] The import documents under `docs/`.

Phase 8, assistant, MCP and email receipts (#2662)

- [x] Shared tool logic with `charges` and `incomeCategory` (a name or the id of one of the caller's own categories); both adapters. `list_investment_transactions` carries each row's lines and `feesByCurrency` / `taxesByCurrency` beside `totalCommission`.
- [x] Confirmation card and email trade card show each line.
- [x] Email profile commission as one FEE line. The issue asked for a TAX line on a dividend; the spec (7.4, 16) keeps a FEE line, reported on #2662.

Phase 9, description as cash payee preference (#2663)

- [x] The preference and its use by the cash payee label. Built in PR #2690 (cc8f13418, c9d829f1e), with `20261202090000_investment_description_as_cash_payee_preference.sql`.

Phase 10, end-to-end tests, user documentation and translations (#2664)

- [x] Playwright spec (`e2e/tests/investment-charges.spec.ts`): a BUY with two fees and a tax, a dividend with three taxes and an income category checked in the cash register, a category report and a budget, a legacy single-commission row, the refusal of a changed commission across several lines, and an investment line with charges inside a split; and the retaken screenshot `investment-dividend-charges`.
- [ ] End-to-end cases still to add, now that both phases have landed: the description-as-payee preference (phase 9, #2663; the Playwright file's header still says it has not landed) and a scheduled trade's lines (phase 6, #2660).
- [x] User documentation pages: investments (phase 4's section, plus the picture), reports, budgets, categories and the QIF, Money and KMyMoney import pages. The reports page says a trading charge is both a category expense and inside the realized gain; since #2916 it names every surface that carries either note. Each of phases 6, 8 and 9 adds its own page text with its change.
- [x] Every locale translated for the keys that have landed (phases 2 to 5 and 7); the keys of phases 6, 8 and 9 are translated by those phases' own last commit.
- [x] Invariant statuses updated: INV-CHARGE-001 to 006 are `enforced` since #2916, which shipped the commit-check migration below, the remaining disclosures, the importers' same-action resolver and its writer guard, and the tests each entry names.
- [ ] Retire this plan into the spec (`docs/specs/investment-charges.md`, already canonical) once the open boxes above are done.

A release after the one that ships phase 2

- [x] (#2916, `20261208033446_investment_commission_check_triggers.sql`) A migration marked `-- contract-after:` that reconciles the rows a previous-release pod wrote during the rollout (a commission with no line gets its line through `backfill_investment_charge_lines`; a commission its lines do not come to is settled by a stated rule) and installs the two constraint triggers of `investment_commission_is_charge_sum`, with the statements of `backend/test/helpers/investment-commission-check.ts`. INV-CHARGE-001 moves to `enforced` then.
