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

- [ ] `investmentCategoryPostingsSql`.
- [ ] The migration of spec 11.4 (an Income category moves from an income action's cash row to `income_category_id`), with its `LEGACY_NORMALIZATIONS` entry, in the pull request that ships the query.
- [ ] Decide what deleting a category does to a charge line or a distribution that holds it, before those categories feed reports: today the reference is cleared (spec sections 8 and 12), a delete with a reassign target does not move it, and the delete dialog does not count it.
- [ ] Every consumer of spec 9.4 unions it; the category-keyed consumers gain the linkage exclusion.
- [ ] `tradingCharges` on category figures and their LLM shapes.
- [ ] A posting's drill-down opens its investment transaction.
- [ ] The source scan and the nothing-twice integration fixture.

Phase 4, transaction form and register (#2658)

- [x] Charge-line editor and income category picker.
- [x] Form: the remainder line, gross and net for a distribution, the review note.
- [x] Register: charges, income category, the review marker, filter and notice.
- [ ] Disclosures of spec section 10 on the report components. Moved to phase 3: their note says a categorized charge also appears in category reports, which is true only once phase 3's postings query ships.

Phase 5, investment lines inside split transactions (#2659)

- [ ] `InvestmentSplitDto` and `createEmbeddedForSplit` carry lines and the income category.
- [ ] The split line editor on the client.

Phase 6, scheduled trades (#2660)

- [x] Migration and schema for the template lines and income categories; the data migration of spec 11.5 for a single schedule (the split-line half shipped with phase 2).
- [x] Create, update, posting and projection read the template's lines.
- [x] Schedule form, Post dialog and override dialog.
- [ ] A scheduled split's investment line states its lines and income category: the columns exist (`scheduled_investment_charges.scheduled_transaction_split_id`, `scheduled_transaction_splits.investment_income_category_id`); the writer, the posting through `createEmbeddedForSplit` and the override JSON's `investment.charges` follow phase 5's split line DTO.

Phase 7, imports (#2661)

- [ ] QIF and CSV: one FEE line, the optional CSV tax column, a distribution's total as the net.
- [ ] Money: the same derivation, the income category on the investment row.
- [ ] KMyMoney: one line per expense split with its category, the income category.
- [ ] No category on a linked cash row; the summary lists what could not be held.
- [ ] The import documents under `docs/`.

Phase 8, assistant, MCP and email receipts (#2662)

- [ ] Shared tool logic with `charges` and `incomeCategoryId`; both adapters.
- [ ] Confirmation card and email trade card show each line.
- [ ] Email profile commission as one FEE line.

Phase 9, description as cash payee preference (#2663)

- [ ] The preference and its use by the cash payee label.

Phase 10, end-to-end tests, user documentation and translations (#2664)

- [ ] Playwright spec and retaken screenshots.
- [ ] User documentation pages.
- [ ] Every locale translated.
- [ ] Invariant statuses and verification-matrix cells updated; the plan retired into the spec.

A release after the one that ships phase 2

- [ ] A migration marked `-- contract-after:` that reconciles the rows a previous-release pod wrote during the rollout (a commission with no line gets its line through `backfill_investment_charge_lines`; a commission its lines do not come to is settled by a stated rule) and installs the two constraint triggers of `investment_commission_is_charge_sum`, with the statements of `backend/test/helpers/investment-commission-check.ts`. INV-CHARGE-001 moves to `enforced` then.
