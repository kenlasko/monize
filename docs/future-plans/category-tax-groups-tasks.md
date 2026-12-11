# Category groups, budget marks and tax reporting: task list

> Companion to [`category-tax-groups.md`](./category-tax-groups.md) (the design). One task per session and per PR, each based on `main` and opened once its dependencies have merged. Section references point at the design. Re-locate code by symbol, never by line.

## Read first, every session

- The design's section 3 decisions are Ken's. Section 13 questions are implemented at their recorded default unless the tracker says otherwise.
- **One effective-value helper each** (CT-6): effective group, effective mark and effective budget group are each computed in one function, and every reader calls it. A second implementation is off the plan.
- **Tax fields never inherit** (decision 11) and are **never cleared on untick** (CT-4).
- **The keyword list** in `getTaxSummary` is deleted only by C1. Until then it feeds the legacy fields alone.
- Backend tasks: read `backend/CLAUDE.md`. Migration tasks: `database/CLAUDE.md`. Import tasks: `docs/import-ms-money.md` and `docs/ms-money-data-model.md`. Frontend tasks: `frontend/CLAUDE.md`.
- **Definition of done** for every task, besides its own acceptance: the layer's "Required before you push" list in `AGENTS.md`, with new files staged before the guards run. English strings first, then `npm run i18n:pseudo`; the other locales are the last commit of the PR that adds the strings. A changed user-facing screen updates its `website/docs/` page and screenshots in the same PR.

## Deployment safety

| Class | Meaning |
|---|---|
| **none** | Schema or code nothing reads yet, tests, docs. |
| **neutral** | A live path changes but reads the same for every existing user, because no category has a mark, group or tax setting until a user or an import sets one. |
| **visible** | Changes what a user sees or can do. |

## Task graph

| ID | Task | Depends on | Deploy impact |
|---|---|---|---|
| B1 | Schema: three tables, category columns, tax-year preference, RLS, backup coverage, entities | none | none |
| B2 | Category groups API; category group, mark and abbreviation fields; effective-value helpers; quick-add abbreviation | B1 | none |
| B3 | Tax forms and lines API; category tax fields; `applyTaxToDescendants` | B1 | none |
| B4 | Budgets read the effective budget group (Health Score, 50/30/20, wizard defaults) | B2 | neutral |
| B5 | Tax Summary v2 response beside the legacy fields | B3 | neutral |
| B6 | Category-group group-by and filter in custom and built-in reports | B2 | none |
| B7 | `group:` transaction search term | B2 | none |
| B8 | MCP and AI tools: category fields, group filter | B2, B3, B6 | visible (LLM) |
| F1 | Category form: abbreviation, group (create), mark, tax section (create/search form and line), apply to subcategories | B2, B3 | visible |
| F2 | Categories page: group-by, group filter, Group and Tax columns, Manage groups dialog | B2 | visible |
| F3 | Tools, Taxes: "Tax forms & lines" card and page; "Suggest tax categories" | B3 | visible |
| F4 | Budget line "Inherit" display and wizard prefill | B4 | visible |
| F5 | Tax Summary v2 UI, drill, CSV, receipt coverage; tax-year preference in Settings | B5 | visible |
| F6 | Report group-by UI; search help for `group:`; category picker matches abbreviation | B6, B7, B2 | visible |
| I1 | Money import: groups, marks, abbreviation, comment, tax include, forms and lines by edition | B2, B3 | visible (import) |
| I2 | QIF import: `T` flag and `R` TXF refnum through the US catalogue | I1 | visible (import) |
| C1 | Remove the legacy Tax Summary fields and the keyword list | F5 | none |
| D1 | Docs: `docs/ms-money-data-model.md`, `docs/import-ms-money.md`, invariants catalog entries, retire this plan to `docs/specs/` | I1, C1 | none |

B2 and B3 are independent; so are B4 to B7 once their dependency is in. I1 can start as soon as B2 and B3 merge, in parallel with the frontend.

## B1. Schema

**Files.** A new migration in `database/migrations/` plus `database/schema.sql`. New entities for `category_groups`, `tax_forms` and `tax_form_lines` in a new `backend/src/tax-forms/` module and in `backend/src/categories/entities/`. `backend/src/categories/entities/category.entity.ts` gains the section 5 columns. `backend/src/users/entities/user-preference.entity.ts` gains the two tax-year columns. RLS policies and backup coverage follow the existing per-user tables.

**Acceptance.**
- Section 5 exactly, including the composite FK with `ON DELETE SET NULL (tax_form_line_id)` and the partial unique index on abbreviation.
- `migration:lint`, `scripts/verify-schema.sh`, `check-migration-prefixes`, the RLS and backup guards, and `entity-varchar-capacity.spec.ts` all pass.
- An integration test: deleting a form nulls both `tax_form_id` and `tax_form_line_id` on its categories, and deleting a line nulls only the line.

## B2. Category groups, marks, abbreviation

**Files.** A new `category-groups.service.ts` plus controller and DTOs. `backend/src/categories/categories.service.ts`, `dto/create-category.dto.ts`, `dto/update-category.dto.ts`. A new `category-effective.util.ts`. `backend/src/transactions/quick-add/quick-add-names.util.ts` for the exact-abbreviation match. `backend/src/categories/joint-categories.service.ts` for CT-9.

**Acceptance.**
- The section 8.1 fields round-trip. The section 6 mark cells are accepted and rejected as the table says. A move that changes type clears the marks that no longer fit and lists them (CT-1).
- Effective group and effective mark through two ancestors. A duplicate abbreviation answers 409 (CT-5).
- Quick-add resolves an exact abbreviation before name matching.
- The category list read adds one query at most (no N+1 for effective values).

## B3. Tax forms and lines

**Files.** A new `tax-forms.service.ts`, `tax-form-lines.service.ts`, controllers and DTOs in `backend/src/tax-forms/`. The category service and DTOs for the tax fields.

**Acceptance.**
- Section 8.2 endpoints. The `search` query matches form name, line name and line number. Delete answers 409 with the category count unless `clearReferences`.
- The section 6 treatment cells; CT-2 rejects a line from another form; CT-3 clears the percentage when the treatment changes; CT-4: unticking keeps every field.
- `applyTaxToDescendants` skips the descendants the treatment does not fit and returns the count it changed.

## B4. Budgets read the effective budget group

**Files.** `backend/src/budgets/budget-health-reports.service.ts`, `backend/src/budgets/budget-reports.service.ts`, `backend/src/budgets/budget-generator.service.ts`, and the helper from CT-6.

**Acceptance.**
- Every reader of `categoryGroup` calls the helper; a grep for `.categoryGroup ===` outside it finds nothing.
- For a user with no marks, the Health Score and 50/30/20 outputs are byte-equal to `main` on the demo seed.
- A line with NULL and a category marked NEED counts as NEED; an income mark gives no group.

## B5. Tax Summary v2

**Files.** `backend/src/built-in-reports/tax-recurring-reports.service.ts`, `backend/src/built-in-reports/dto/tax-summary.dto.ts`, `backend/src/built-in-reports/built-in-reports.controller.ts` (tax-year params).

**Acceptance.**
- The section 9 truth table row for row, plus the section 12 Tax Summary cases.
- The section 8.3 shape; the legacy fields are unchanged on `main`'s fixtures.
- CT-7: a transfer to an RRSP account under a tax-included transfer category counts once, on the outgoing leg.
- The query keeps `INVESTMENT_EXCLUSION`, the asset-value-change exclusion and the investment postings union. Coverage uses one aggregate over `transaction_attachments`, not a per-row query.

## B6. Reports by category group

**Files.** `backend/src/reports/entities/` (the `GroupByType` enum), `backend/src/reports/reports.service.ts`, `backend/src/reports/dto/create-custom-report.dto.ts`, and the built-in spending and income-vs-expense services.

**Acceptance.** CATEGORY_GROUP totals equal the summed category totals, with an "No group" bucket. The `categoryGroupIds` filter uses effective groups.

## B7. `group:` search term

**Files.** `backend/src/transactions/transaction-search.util.ts`, `backend/src/transactions/transaction-search-parse.util.ts`.

**Acceptance.** Contains and exact matching; a split line's category matches; `-group:` negates; `searchInterpretation` echoes it.

## B8. MCP and AI

**Files.** `backend/src/mcp/tools/categories.tool.ts`, `backend/src/mcp/tools/reports.tool.ts`, `backend/src/ai/query/tool-definitions.ts`. Read `docs/backend/mcp.md` first.

**Acceptance.** `list_categories` returns the section 8.1 fields. `generate_report` accepts `categoryGroups` by name. The tax summary is reachable and its totals follow the null-total rule.

## F1. Category form

**Files.** `frontend/src/components/categories/CategoryForm.tsx` and its test. New `CategoryTaxFields.tsx` and `CategoryGroupSelect.tsx` in `frontend/src/components/categories/`. Types and API clients.

**Acceptance.**
- The section 11 layout. Mark options follow the category type; the tax fields grey out on untick and keep their values.
- The line Combobox lists only the chosen form's lines, and changing the form clears the line.
- Create-new works for group, form and line (form search covers lines).
- "Apply to N subcategories" appears only on a parent with children.

## F2. Categories page

**Files.** `frontend/src/components/categories/CategoryList.tsx`, the Categories page, a new `ManageCategoryGroupsDialog.tsx`, and the hideable-columns registry.

**Acceptance.** Group-by and filter; the two new columns can be hidden; the Manage groups dialog renames, deletes (showing the category count) and creates.

## F3. Tools, Taxes: forms and lines

**Files.** The Taxes page (add the card to `TAX_TOOLS`), a new page at route /taxes/forms, and a new `TaxFormsManager.tsx` in `frontend/src/components/taxes/`.

**Acceptance.**
- Form CRUD and line CRUD with category counts.
- A delete that is in use shows the count and confirms `clearReferences`.
- "Suggest tax categories" lists keyword matches (the list moves here from the backend) and applies only the rows the user ticks.

## F4. Budget inheritance UI

**Files.** `frontend/src/components/budgets/BudgetCategoryForm.tsx`, `frontend/src/components/budgets/BudgetWizardCategories.tsx`.

**Acceptance.** The empty choice reads "Inherit (Necessary)", or "Inherit (none)"; the wizard pre-fills from the effective mark.

## F5. Tax Summary UI

**Files.** `frontend/src/components/reports/TaxSummaryReport.tsx` and its test, the types, and the Settings regional preferences.

**Acceptance.**
- The section 11 behaviours. Drill hrefs come from `buildReportRegisterHref` with the line's category ids and the tax-year dates; the missing-receipts drill adds `-has:attachment`.
- The CSV has one row per category.
- The empty state appears when no category is tax-included.
- A tax year starting 6 April is labelled "2026-2027".

## F6. Group surfaces

**Files.** The custom report editor, `frontend/src/components/transactions/SearchSyntaxHelp.tsx`, and the category picker.

**Acceptance.** Reports can group and filter by group; the search help lists `group:`; typing an exact abbreviation in the picker puts that category first.

## I1. Money import

**Files.**
- `backend/src/import/mny/tables/read-reference.ts` (read `szAls`, `mComment`, `lConcept`, `lType`) and a new `TXSRC` reader.
- `backend/src/import/mny/model/mny-rows.ts`.
- New `money-category-groups.ts` (the id table, section 10.1) and `money-tax-lines.ts` (the US and CA catalogues, section 10.3) in `backend/src/import/mny/model/`.
- A new `map-category-attributes.ts` in `backend/src/import/mny/map/`, plus writers.
- Warnings in `backend/src/import/mny/model/mny-warnings.ts`.
- `mny-inspect.ts` gains a "category attributes" summary block.

**Acceptance.**
- On `money2008.mny`: the groups and marks import, and its 39 category links (srct 1; 9 further TXSRC rows have srct 3 and are not category links) give 26 US lines on 7 forms and 43 tax categories: 19 TAXABLE_INCOME, 18 DEDUCTIBLE, 6 TAX_PAID.
- On `sample-money2000-de.mny`: 21 neutral lines on one form, 41 categories linked, `tax_include` false on all (CT-4, CT-8), and German group names when the importing user's language is German.
- Fixture-wide tests: every `lConcept` is in the table or -1/-2; every `lType` is in -1..3. Remember that a new fixture joins every fixture-wide test.
- A manual run on Ken's file (not committed): the section 10.2 counts (77 / 29 / 40 / 8, 10 forms, 2 abbreviations, 1 comment), quoted in the PR.
- Re-import into a user who already has a same-named group or form reuses it.

## I2. QIF import

**Files.** `backend/src/import/qif-parser.ts`, the QIF category writer.

**Acceptance.** `T` sets `tax_include`. `R<n>` resolves through the US catalogue to a form and line, and an unknown `R` value creates a neutral line as in section 10.4.

## C1. Cleanup

**Files.** The Tax Summary service and DTO, and the frontend types.

**Acceptance.** The keyword list and `incomeBySource` / `deductibleExpenses` / `allExpenses` are gone, and nothing references them (grep both layers, MCP and AI).

## D1. Docs

**Acceptance.**
- `docs/ms-money-data-model.md` documents `lConcept`, `lType` (0-3), `TXSRC`, `DHD.lcid` and the `obres.dll` table.
- `docs/import-ms-money.md` lists what migrates.
- Invariant catalog entries replace CT-1 to CT-9.
- The plan moves into the specs folder under the same name.
