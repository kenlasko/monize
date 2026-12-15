# Category groups, budget marks and tax reporting

Specification of category groups, budget marks and tax reporting: every option Microsoft Money's category dialog offers except "Assign cash flow transactions" (Abbreviation, Comment, Category Group, "Mark as" for budgeting and trending, "Include on Tax Reports" with a tax form, form line and form copy), user-managed tax forms and lines under Tools, Taxes, a Tax Summary rebuilt on those fields, and a Money `.mny` import that carries all of it across. The design decisions of section 3 were made by Ken on 2026-12-11 and the feature shipped from branch `feat/category-tax-groups` on 2026-12-11 and 2026-12-12, one task at a time. Section 13 records how each open question was answered, and section 15 holds what is still open. The plan is retired and this document is kept as the specification the code is held to.

## 1. Goal

Give a Monize category every option Microsoft Money's category dialog offers, except "Assign cash flow transactions": Abbreviation, Comment, Category Group, "Mark as" for budgeting and trending, and "Include on Tax Reports" with a tax form, form line and form copy. Users create and manage tax forms and lines under Tools, Taxes. The Tax Summary report is rebuilt on these fields and no longer guesses from category names. A Money `.mny` import carries all of it across.

## 2. What exists

| Area | Today | Where |
|---|---|---|
| Category | name, description, icon, colour, type (income/expense/transfer), parent | `backend/src/categories/entities/category.entity.ts` |
| Need/Want/Saving | per budget line, nullable; drives the 50/30/20 summary and the Budget Health Score (a NEED line over budget weighs 1.5) | `backend/src/budgets/entities/budget-category.entity.ts`, `backend/src/budgets/budget-health-reports.service.ts` |
| Tax Summary | deductibility guessed from a hard-coded keyword list matched against category names ("medical", "rrsp", "tuition"...) | `backend/src/built-in-reports/tax-recurring-reports.service.ts` (`getTaxSummary`) |
| Tools, Taxes | card page with one tool, Payroll Deductions; owner-only nav link | the Taxes page (route /taxes), `frontend/src/lib/nav-links.ts` |
| Create-from-dropdown | `Combobox` `onCreateNew`, as the payee picker uses | `frontend/src/components/ui/Combobox.tsx` |
| Register drill and attachment search | `buildReportRegisterHref`, `has:attachment` search term | `frontend/src/lib/transactions-href.ts`, `backend/src/transactions/transaction-search.util.ts` |
| Money import | reads `CAT.fTax`, then drops it; `szAls`, `mComment`, `lConcept`, `lType` and `TXSRC` are not read | `backend/src/import/mny/tables/read-reference.ts` |
| QIF import | parses the category `T` (tax-related) and `R` (tax schedule) fields, then drops them | `backend/src/import/qif-parser.ts` |

## 3. Product decisions (Ken, 2026-12-11)

1. **Mark as** is a category field. Its values are Necessary, Discretionary and Savings for expense and transfer categories, and Regular income and Irregular income for income categories. A budget line's Need/Want/Saving defaults to its category's mark. A line can still be set explicitly. Income marks do not touch budget lines.
2. **Category groups** are user-defined named groups that cut across the parent/child tree. A category belongs to at most one group. A category with no group of its own takes its nearest ancestor's. Groups are created inline from the category form's dropdown and managed from the Categories page.
3. **Tax treatment.** Ticking "Include on Tax Reports" enables a Treatment field: Taxable income, Non-taxable income, Deductible expense, Tax credit, Tax paid, or Informational. Deductible and credit carry an optional percentage (for example meals at 50%). Ken did not ask for Tax paid; section 13 Q1 covers it.
4. **No starter tax-form sets.** Users build their own forms and lines, inline or under Tools, Taxes. Import creates forms and lines from the file.
5. **Tax lines belong to a form.** A line can only be picked after a form, and only from that form's lines. Both are optional on an included category. A category may be on several tax form lines, on one form or on several, each with its own copy (issue #3016, section 15).
6. **Abbreviation** is a new optional field. Money's Comment maps to the existing description.
7. **Tax Summary** groups by treatment, then form (and copy), then line, then category. It applies percentages, has an Unassigned bucket, and drills to the register. CSV export continues. Each line shows receipt coverage with a missing-receipts drill. The tax year can start on any month and day.
8. **Groups appear** on the Categories page (group-by and filter), in reports (group-by and filter), in transaction search (`group:`), and in the MCP and AI tools.
9. **Money import** migrates every field above (Ken, mid-session). It was measured on Ken's file and on the German files from issue #2975 (section 10).
10. The keyword list is removed from the report. It survives only as an opt-in "Suggest tax categories" helper under Tools, Taxes, so existing users are not left with an empty report and no way forward.
11. Tax fields do not inherit from a parent; they are set per category, as in Money. The form offers "Apply to N subcategories" when saving tax settings on a parent.
12. Tax settings survive unticking "Include on Tax Reports". The fields grey out, as in Money, and the values stay. Import relies on this: 7 categories in Ken's file and all 41 in the German file have a line with `fTax` off.

## 4. Definitions

- **Effective group** of a category: its own `category_group_id`, else that of its nearest ancestor that has one, else none.
- **Effective mark**: the same walk over `budget_mark`.
- **Effective budget group** of a budget line: the line's own `category_group` when set; else its category's effective mark when that is NEED, WANT or SAVING; else none.
- **Tax-included category**: `tax_include = true`. Only these reach the Tax Summary's sections.
- **Claimable amount**: the category's net amount times `tax_percentage / 100` when the treatment is DEDUCTIBLE or CREDIT and a percentage is set; otherwise the net amount. On a tax form line, the treatment and percentage are the line's own (`category_tax_lines.tax_treatment`, issue #3047), or the category's when the line has none.
- **Tax year N**: from (N, start month, start day) up to the day before the same date in N+1. It is labelled "N" when it starts on 1 January and "N-(N+1)" otherwise.

## 5. Data model

New tables, each with `user_id`, the standard RLS policy (`docs/row-level-security-contract.md`) and backup coverage (`docs/backup-restore-contract.md`):

| Table | Columns |
|---|---|
| `category_groups` | `id`, `user_id`, `name` varchar(255), `description` text null, `created_at`. Unique `(user_id, lower(name))`. |
| `tax_forms` | `id`, `user_id`, `name` varchar(255), `description` text null, `jurisdiction` varchar(50) null (free text such as "CA", "US", "DE"), `external_ref` varchar(50) null, `created_at`. Unique `(user_id, lower(name))`. |
| `tax_form_lines` | `id`, `user_id`, `tax_form_id` (FK, cascade), `line_number` varchar(50) null, `name` varchar(255), `external_ref` varchar(50) null (for example `TXF:460`), `created_at`. Unique `(id, tax_form_id)` for the composite FK; unique `(tax_form_id, lower(coalesce(line_number,'')), lower(name))`. |

New columns on `categories`:

| Column | Type | Rule |
|---|---|---|
| `category_group_id` | uuid null | FK `category_groups`, ON DELETE SET NULL |
| `budget_mark` | varchar(20) null | CHECK in NEED, WANT, SAVING, REGULAR_INCOME, IRREGULAR_INCOME |
| `abbreviation` | varchar(20) null | unique per user on `lower(abbreviation)` where not null |
| `tax_include` | boolean not null default false | |
| `tax_treatment` | varchar(20) null | CHECK in TAXABLE_INCOME, NON_TAXABLE_INCOME, DEDUCTIBLE, CREDIT, TAX_PAID, INFORMATIONAL |
| `tax_percentage` | numeric(5,2) null | CHECK `> 0 AND <= 100`; non-null only when the treatment is DEDUCTIBLE or CREDIT |
| `tax_form_id` | uuid null | superseded by `category_tax_lines` (below); read by nothing since issue #3016, which writes each category's first link here as a mirror for the previous release (a rolling deployment or a rollback); dropped by a later release |
| `tax_form_line_id` | uuid null | superseded, as `tax_form_id` |
| `tax_form_copy` | varchar(50) null | superseded, as `tax_form_id` |

The tax form lines a category is reported on are rows of `category_tax_lines` (migration `20261213151046`, issue #3016):

| Column | Type | Rule |
|---|---|---|
| `category_id` | uuid not null | composite FK `(category_id, user_id)` to `categories (id, user_id)`, ON DELETE CASCADE |
| `tax_form_id` | uuid not null | composite FK `(tax_form_id, user_id)` to `tax_forms`, ON DELETE CASCADE |
| `tax_form_line_id` | uuid null | composite FK `(tax_form_line_id, tax_form_id)` to `tax_form_lines (id, tax_form_id)`, ON DELETE CASCADE |
| `tax_form_copy` | varchar(50) null | free text, such as "2" or "Rental: Main St" |
| `position` | smallint not null default 0 | the order the category's links are listed in |
| `tax_treatment` | varchar(20) null | the treatment on this line (migration `20261214215725`, issue #3047); the same CHECK as the category's; null means the line follows the category's own treatment and percentage |
| `tax_percentage` | numeric(5,2) null | CHECK `> 0 AND <= 100`; non-null only when this line's treatment is DEDUCTIBLE or CREDIT |

The tags a link requires are rows of `category_tax_line_tags` (migration `20261213174131`, issue #3021):

| Column | Type | Rule |
|---|---|---|
| `category_tax_line_id` | uuid not null | composite FK `(category_tax_line_id, user_id)` to `category_tax_lines (id, user_id)`, ON DELETE CASCADE |
| `tag_id` | uuid not null | composite FK `(tag_id, user_id)` to `tags (id, user_id)`, ON DELETE CASCADE |
| `user_id` | uuid not null | the owner; the categories' delegation read arm and owner-only delete |

Primary key `(category_tax_line_id, tag_id)`. A link with no row counts every row of its category; a link with rows counts a row whose transaction, or whose split line, carries any of them (section 15, "Tax form lines that require tags").

The payees a link counts are rows of `category_tax_line_payees` (migration `20261214201024`, issue #3044):

| Column | Type | Rule |
|---|---|---|
| `category_tax_line_id` | uuid not null | composite FK `(category_tax_line_id, user_id)` to `category_tax_lines (id, user_id)`, ON DELETE CASCADE |
| `payee_id` | uuid not null | composite FK `(payee_id, user_id)` to `payees (id, user_id)` (`uq_payees_id_user`), ON DELETE CASCADE |
| `user_id` | uuid not null | the owner; the categories' delegation read arm and owner-only delete |
| `excluded` | boolean not null | false: the link counts only these payees; true: every payee except these |

Primary key `(category_tax_line_id, payee_id)`. A link with no row counts every payee (`payeeMode` `any`); the rows of one link share one `excluded` value, which gives `payeeMode` `only` or `except` (at most 50 payees). A link with both tags and payees counts a row only when both admit it (section 15, "Tax form lines that count some payees").

`UNIQUE NULLS NOT DISTINCT (category_id, tax_form_id, tax_form_line_id, tax_form_copy)`: one form, line and copy appears once per category. The keys cascade rather than SET NULL: a link nulled to "no line" could collide with a form-only link of the same category, and a form delete reaches a link both through the form and through its line.

On `user_preferences`: `tax_year_start_month` smallint default 1 (1-12) and `tax_year_start_day` smallint default 1 (1-31, clamped to the month's length).

The budget line column `budget_categories.category_group` keeps its type. Its NULL changes meaning from "no group" to "inherit", which section 7 (CT-6) covers.

## 6. Allowed values by category type

| Category type | `budget_mark` | `tax_treatment` |
|---|---|---|
| expense | NEED, WANT, SAVING | DEDUCTIBLE, CREDIT, TAX_PAID, INFORMATIONAL |
| transfer | NEED, WANT, SAVING | DEDUCTIBLE, CREDIT, INFORMATIONAL |
| income | REGULAR_INCOME, IRREGULAR_INCOME | TAXABLE_INCOME, NON_TAXABLE_INCOME, INFORMATIONAL |

Ticking "Include on Tax Reports" defaults the treatment to TAXABLE_INCOME for an income category and DEDUCTIBLE otherwise. Transfer categories are allowed because an RRSP or IRA contribution is a transfer, and it is the most common Canadian deduction.

## 7. Invariants (spec-local IDs)

| ID | Statement | Mechanism |
|---|---|---|
| CT-1 | A category's mark and treatment, and each of its tax lines' treatments (issue #3047), fit its type (section 6). | Service validation on write. A move that changes a category's type, along with its descendants', clears the marks and treatments that no longer fit, and the response lists them. |
| CT-2 | Each of a category's tax lines belongs to the tax form named beside it. | Composite FK on `category_tax_lines`; the form is NOT NULL. A repeated form, line and copy is refused by the unique link constraint. |
| CT-3 | A percentage exists only on DEDUCTIBLE or CREDIT, on a category and on each of its tax lines. | CHECKs on both tables, plus a service-side clear when the treatment changes. |
| CT-4 | Tax settings are kept when `tax_include` is false. Only the Tax Summary reads `tax_include`. | No code path clears the tax fields on untick. |
| CT-5 | An abbreviation resolves to exactly one category of its owner. | Partial unique index. |
| CT-6 | A budget line's effective group is computed in one place, so the 50/30/20 summary, the Health Score and the wizard agree. | A single helper beside `budget-health-reports.service.ts`; every reader calls it. |
| CT-7 | The Tax Summary counts a transfer only on its outgoing leg, and only when that leg's category is tax-included. Under a DEDUCTIBLE or CREDIT category it counts only when the leg moves money from an account that is not tax-advantaged into one of the owner's that is (`accounts.is_tax_advantaged`); a leg leaving a tax-advantaged account never counts, and one into an unflagged account, or into another person's, is left out and counted in `uncountedTransferCount`. A transfer counted by a retirement plan's kind that has a tax treatment is the exception: the plan reports it, in the plan's own year, and the category does not (`docs/specs/retirement-accounts.md` section 8, INV-RETIRE-005). | The query adds transfer rows filtered to the debit leg with both accounts' flags (the other account is the linked row's, or a split line's `transfer_account_id`, on the same ledger), and each tax form line applies the rule under its own treatment (issue #3047). The rows a plan counts are dropped first. |
| CT-8 | Import never invents a tax meaning it cannot resolve. An unknown edition or refnum keeps the grouping under neutral names, with a warning. | Section 10.4 |
| CT-9 | Groups, forms and lines are reference data owned by the ledger owner, and joint-account grantees see them as they see the owner's categories. | The same policy as `backend/src/categories/joint-categories.service.ts` |

Catalog IDs (`docs/system-invariants.md`):

| Plan | Catalog | Status |
|---|---|---|
| CT-1 | INV-CATEGORY-005 | partial |
| CT-2 | INV-CATEGORY-006 | enforced |
| CT-3 | INV-CATEGORY-007 | enforced |
| CT-4 | INV-CATEGORY-008 | partial |
| CT-5 | INV-CATEGORY-009 | enforced |
| CT-6 | INV-CATEGORY-010 | partial |
| CT-7 | INV-TAXSUM-001 | enforced |
| CT-8 | INV-IMPORT-007 | enforced |
| CT-9 | INV-CATEGORY-011 | partial |

## 8. Data contracts

### 8.1 Category read and write

Every category response adds: `categoryGroupId`, `effectiveCategoryGroupId`, `effectiveCategoryGroupName`, `budgetMark`, `effectiveBudgetMark`, `abbreviation`, `taxInclude`, `taxTreatment`, `taxPercentage`, `taxLines` (each `{ taxFormId, taxFormLineId | null, taxFormCopy | null, requiredTagIds }`, in order). Create and update accept the non-effective fields; `taxLines`, when sent, replaces the stored list (at most 20, an empty list clears it). A link sent without `requiredTagIds` keeps the tags the stored link of the same form, line and copy requires, an empty list clears them, and a tag that is not the caller's is refused (404) before anything is written (at most 20 per link). A link sent with neither `payeeMode` nor `payeeIds` keeps the stored link's payee rule; `payeeIds` without `payeeMode` is refused (400), and a payee that is not the caller's is refused (404) (at most 50 per link, issue #3044). An update may carry `expectedTaxLines`, the lines the client read: it is refused (409), writing nothing, when the stored lines differ. `applyTaxToDescendants: true` on update copies `taxInclude`, `taxTreatment`, `taxPercentage` and `taxLines` to every descendant that the treatment fits (CT-1), and reports how many changed.

### 8.2 Groups, forms, lines

- `GET/POST/PATCH/DELETE /category-groups`. A list item carries `categoryCount` and `customReportCount`. Delete clears the reference on the group's categories (ON DELETE SET NULL); the UI names both counts before deleting. A group a saved custom report's `filters.categoryGroupIds` names (no foreign key) answers 409 with the report count unless `?clearReferences=true`, which removes the id from those filters in the delete's transaction, dropping the key when none is left. A filter id that names no live group (a report saved after the delete) is ignored, and a filter of dead ids only reads as no group filter (`backend/src/reports/category-group-scope.ts`).
- `GET/POST/PATCH/DELETE /tax-forms` and `/tax-forms/:id/lines`. `GET /tax-forms?search=` matches the form name, line name and line number, for the dropdown search. A list item carries `categoryCount` and `retirementKindCount` (the retirement plan contribution kinds reporting on it, `docs/specs/retirement-accounts.md` section 6.4). Deleting a form or line that categories or retirement plan kinds use answers 409 with both counts unless `?clearReferences=true`; `expectedCategories` and `expectedRetirementKinds` carry the counts the confirmation showed, and a delete that would clear more of either is refused before anything is deleted. The response carries `categoriesCleared` and `retirementKindsCleared`.

### 8.3 Tax Summary response (replaces the current `TaxSummaryResponse` shape)

```
taxYear: { year, label, startDate, endDate }
currency, missingCurrencies, excludedCount            (unchanged meaning)
sections: [{
  treatment,
  total, claimable,
  forms: [{
    formId | null, formName | null, copy | null,
    total, claimable,
    lines: [{
      lineId | null, lineNumber | null, lineName | null,
      total, claimable, transactionCount, withAttachmentCount,
      categories: [{ categoryId, name, percentage | null, total, claimable,
                     transactionCount, withAttachmentCount,
                     requiredTagIds, requiredTagNames,
                     payeeMode, payeeIds, payeeNames, mixedRules,
                     planTransactionCount }],
      plans: [{ planId, kindId, name, startDate, endDate, aligned,
                total, claimable, transactionCount, withAttachmentCount,
                missingCurrencies }]   (empty when none)
    }]
  }]
}]
totals: { taxableIncome, nonTaxableIncome, deductible, deductibleClaimable,
          credit, creditClaimable, taxPaid }   each as { headline, known }, like today's totals
untrackedCategoryCount: number  (expense/income categories with activity in the year that are not tax-included)
uncountedTransferCount: number  (tax-included DEDUCTIBLE/CREDIT transfers left out because the account they went into is not one of the owner's tax-advantaged accounts, CT-7)
untaggedRowCount: number  (rows of tax-included categories, a transaction or a split line each, that no line of their category counted for want of a required tag, issue #3021, or because of its payee rule, issue #3044)
```

Amounts are signed by direction within their section: income positive, spending positive as spent, and a refund lowers its category (INV-REPORT-004). The FX handling (whole groups per category, INV-FX-001) is unchanged. Receipt coverage counts distinct register transactions (`transactions.id`) behind each row, with or without at least one `transaction_attachments` row. Investment postings count toward the amounts and toward neither coverage count. `plans` are the retirement plan contributions reported on the line, each over its plan's own contribution window of the tax year; the rows they count are in no category (`docs/specs/retirement-accounts.md` section 8). Each is folded once into its line, form and section, and the line is listed when it has only plans. The legacy fields `incomeBySource`, `deductibleExpenses` and `allExpenses` were removed with the old keyword guess; the response carries only the shape above.

### 8.4 Search and reports

- Transaction search: `group:<name>` matches transactions whose category, or one of whose split categories, has that effective group. `group:=<name>` is exact. The same contains/exact rule as the other fields. A value list, `group:="A"|"B"`, matches any of the groups (`docs/specs/advanced-search.md` section 4.1); a report drill carries a saved filter of several groups that way.
- Custom reports: `GroupByType.CATEGORY_GROUP`, plus a `categoryGroupIds` filter. Built-in Spending by Category and Income vs Expenses gain a group filter and a "by group" toggle.
- MCP: `list_categories` returns the section 8.1 fields. `generate_report` accepts `categoryGroups` (names, resolved like category names). The tax summary becomes reachable through `generate_report` when it is not already.

## 9. Tax Summary truth table

| Category | tax_include | treatment | % | net in year | Section | total | claimable |
|---|---|---|---|---|---|---|---|
| Salary | true | TAXABLE_INCOME | - | +80,000 | Taxable income | 80,000 | 80,000 |
| Dining : Client meals | true | DEDUCTIBLE | 50 | -1,200 | Deductible | 1,200 | 600 |
| Healthcare : Dental | true | CREDIT | - | -900, refund +100 | Tax credit | 800 | 800 |
| RRSP (transfer, outgoing leg, chequing into the flagged RRSP) | true | DEDUCTIBLE | - | -5,000 | Deductible | 5,000 | 5,000 |
| RRSP (same transfer, incoming leg) | true | DEDUCTIBLE | - | +5,000 | not counted (CT-7) | - | - |
| RRSP withdrawal (outgoing leg in the flagged RRSP) | true | DEDUCTIBLE | - | -2,000 | not counted, not in `uncountedTransferCount` (CT-7) | - | - |
| RRSP to TFSA (both flagged) | true | DEDUCTIBLE | - | -1,000 | not counted, not in `uncountedTransferCount` (CT-7) | - | - |
| RRSP (chequing to an unflagged savings account) | true | DEDUCTIBLE | - | -500 | not counted; counted in `uncountedTransferCount` and named in the report's note | - | - |
| Taxes : Federal | true | TAX_PAID | - | -12,000 | Tax paid | 12,000 | 12,000 |
| Groceries | false | DEDUCTIBLE (kept) | - | -7,000 | not shown; counted in `untrackedCategoryCount` | - | - |
| Donations | true | DEDUCTIBLE, no form | - | -300 | Deductible, form "Unassigned" | 300 | 300 |
| Medical, line 33099 requires tag Family (issue #3021) | true | CREDIT | - | -100 tagged Family, -40 untagged | Tax credit, line 33099 | 100 | 100 |
| Medical, the same untagged -40, no other line | true | CREDIT | - | -40 | not counted; counted in `untaggedRowCount` | - | - |
| Medical, also on an informational line with no tag required | true | CREDIT | - | -100 tagged, -40 untagged | line 33099 100, the other line 140; the section 140 (each row once) | 140 | 140 |
| Home office, on Schedule C line 30 as DEDUCTIBLE 50% and on an informational line (issue #3047) | true | per line | 50 on line 30 | -1,000 | Deductible, line 30; and Informational, the other line | 1,000 each | 500 on line 30, 1,000 informational |
| Vehicle, on two DEDUCTIBLE lines of one form, 50% first and 100% second (issue #3047) | true | DEDUCTIBLE on both | 50, 100 | -400 | each line claims at its own percentage (200, 400); the form and the section count the category once, claiming at the first line's percentage (200) | 400 | 200 |
| Medical, line 33099 counts only payee Dr. Lee (issue #3044) | true | CREDIT | - | -100 paid to Dr. Lee, -40 to Pharmacy, -10 no payee | Tax credit, line 33099; the Pharmacy and no-payee rows (2) in `untaggedRowCount` | 100 | 100 |
| Medical, line 33099 counts all payees except Pharmacy | true | CREDIT | - | the same rows | Tax credit, line 33099; 1 row in `untaggedRowCount` | 110 | 110 |
| Medical, line 33099 requires tag Family and counts only Dr. Lee | true | CREDIT | - | -100 Dr. Lee tagged Family, -30 Dr. Lee untagged | Tax credit, line 33099 (both must admit) | 100 | 100 |

## 10. Money import

### 10.1 Measured layout (2026-12-11)

Measured with `npm run mny:inspect -- <file> --table <T> --rows 600` on four files: Ken's file (Money Plus, `DHD.lcid` 4105 en-CA, 330 CAT rows, 72 TXSRC rows), Money's own `sample.mny` (lcid 1033), and the German Money 2000 files from issue #2975 (`backend/src/import/mny/__fixtures__/sample-money2000-de.mny`, lcid 3079, 137 CAT rows, 41 TXSRC rows).

| Money | Meaning | Evidence |
|---|---|---|
| `CAT.lConcept` | Category group id, from a fixed built-in list. Expense groups are 0-37; income groups are 32768 and up. -1 and -2 mean no group. | Every value in all three files falls in the list. Ken's screenshot shows Automobile : Parking in group "Automobile Expenses", and `lConcept` is 26. Ids are the same in the German file; only the names are translated. |
| Group names | Not stored in the file. They are a string table in Money's `obres.dll`: entry *i* is expense id *i* for 0-37 (blank at 5, 16 and 23). Income id 32768+k is entry 38+k for k 0-2 and entry 39+k for k of 4 and above. | Parsed from the Money Plus install; checked against all 31 income categories in the three files. |
| `CAT.lType` | Mark as: 0 Necessary, 1 Discretionary, 2 Regular income, 3 Irregular income, -1 the roots. | Parking is 1 ("Discretionary" in the screenshot). No file has a mark that conflicts with its income/expense root. |
| `CAT.fTax` | Include on Tax Reports | 70 of 330 in Ken's file; 0 of 137 in the German file |
| `TXSRC` | `srct` 1: `lHsrc` is a category handle, `txn` a tax-line refnum, `txcpy` the form copy (1 = the default copy). `srct` 3 rows (9 in `money2008.mny` and `money2001.mny`) name neither a category nor an account and are ignored. | 72 of 72 and 41 of 41 rows resolve to a category |
| `txn` | Edition-specific. US Money uses TXF refnums 256-685 (`tax.tbl`, 428 refs); Canadian lines are 701-795 (`taxCDN.tbl`, 89 refs). The German edition reuses numbers from the US range with other meanings: 574 is capital income in German, Form 4835 "CCC loans" in US; 607 is salary in German, US "Med savings contrib". | Ken's file: 31 distinct codes, all resolve in the US or CA table, with meanings matching the categories (460 W-2 Salary on Wages & Salary; 715 T1 line 127 on Capital Gains). |
| `CAT.szAls`, `CAT.mComment` | Abbreviation, Comment | Ken's file: 2 abbreviations ("EM", "do"), 1 comment |
| `DHD.lcid` | File locale | Ken's 4105 (en-CA), sample 1033 (en-US), German 3079 (de-AT), Spanish fixture 3082 |

### 10.2 Mapping

- **Groups.** One Monize group per distinct `lConcept` in use, named from an embedded id table. Names are translated through Monize's own i18n catalogue in the importing user's language (English source text from the table above). An existing group with the same name is reused.
- **Mark.** `lType` 0, 1, 2 and 3 map to NEED, WANT, REGULAR_INCOME and IRREGULAR_INCOME. A mark that does not fit the imported category's type (CT-1) is dropped with a warning.
- **Abbreviation** comes from `szAls`. A case-insensitive duplicate keeps the lowest `hcat` and warns. **Comment**: `mComment` fills `description` when it is empty.
- **Tax.** `tax_include` = `fTax`. From `TXSRC`, the edition catalogue (10.3) supplies the form name, line number, line name and `external_ref`. One `tax_forms` row is created per form, and one `tax_form_lines` row per refnum in use. Every `TXSRC` row of a category becomes one of its tax lines (`category_tax_lines`, issue #3016), in `htxsrc` order. `txcpy` above 1 becomes `tax_form_copy` = that number. Treatment, from the first link, when the catalogue row's sign is E and its form is a withholding form (W-2, 1099-G withholding, 1099R withholding) or the category's group is one of 2, 4, 6 or 7 (state, federal, Medicare and Social Security taxes): TAX_PAID. Otherwise DEDUCTIBLE for expense categories and TAXABLE_INCOME for income. On Ken's file this gives 77 tax categories (fTax on, or a line): 29 TAXABLE_INCOME, 40 DEDUCTIBLE, and 8 TAX_PAID (Taxes : Federal Income Tax, State/Provincial, CPP/QPP Contributions, EI Premiums, Local Income Tax, Social Security Tax, State Income Tax, Medicare Tax). They use 10 forms: Schedule A 22, W-2 15, Form 2441 12, Form 1040 9, Schedule B 4, 1099-G 3, T1 General 3, 1099R 2, Schedule C 1, Schedule E 1.
- **Form names.** A US form takes its `tax.tbl` header name ("Schedule A", "W-2"). Canadian headers name T1 sections ("Total Income", "Net income"), so every Canadian line goes on one form, "T1 General", and the line number comes from the `Line` column (`1998:T1:104`).

### 10.3 Edition catalogues

| `lcid` | Catalogue |
|---|---|
| 1033 (en-US) | US (TXF refnums) |
| 4105 (en-CA) | US + CA (Money Plus ships both; Ken's file uses both) |
| any other | none: section 10.4 |

The catalogue is a static TypeScript table of refnum, form, line number, line name and sign, generated once from the Money Plus install's `WebCache/tax.tbl` and `taxCDN.tbl`. Section 13 Q4 covers the provenance question.

### 10.4 Unknown edition or refnum (CT-8)

For each file with no catalogue, one form is created, named "Microsoft Money tax lines" with `jurisdiction` set to the locale tag. It gets one line per distinct refnum, named "Line <txn>", with `external_ref` `MNY:<lcid>:<txn>`. Categories that share a refnum share the line, so renaming the line once fixes all of them. The treatment follows the category type only. The import report lists these lines under a warning. For the German file that means one form with 21 lines.

## 11. Frontend structure

- **Category form** (`frontend/src/components/categories/CategoryForm.tsx`): new fields Abbreviation and Category group (Combobox with create), then a "Budgeting and trending" Mark-as select filtered by type, then a "Tax" section: Include checkbox, Treatment, Percentage, Tax form (Combobox: search across forms and lines, create), Form line (filtered by the form, create), Form copy. Tax fields grey out when the box is unticked (CT-4). Saving tax settings on a parent with children offers "Apply to N subcategories".
- **Categories page**: group-by Category group, a group filter, Group and Tax columns that can be hidden (the hideable-columns pattern), and a "Manage groups" dialog.
- **Tools, Taxes**: a second card, "Tax forms & lines" (route /taxes/forms). Two panes: forms list, and the selected form's lines with category counts. Also a "Suggest tax categories" action that proposes ticking categories that match the old keyword list, applied only after the user confirms.
- **Budgets**: the line form shows "Inherit (Necessary)" as the empty choice; the wizard pre-fills from the effective mark.
- **Tax Summary** (`frontend/src/components/reports/TaxSummaryReport.tsx`): a tax-year picker that honours the preference, collapsible sections, Total and Claimable columns, and a coverage pill such as "12 of 15 with receipts". Clicking a line or category drills via `buildReportRegisterHref`; the missing-receipts drill adds `-has:attachment`. An empty state links to the category settings and the suggester. The CSV is one row per category with section, form, copy and line columns.
- **Settings**: tax-year start month and day, under regional preferences.

## 12. Test matrix

| Layer | Cases |
|---|---|
| Category service | every section 6 cell, accepted and rejected; the CT-1 clear on a type-changing move; CT-2 line-form mismatch; CT-3 percentage on a non-deductible treatment; CT-5 duplicate abbreviation; effective group and mark through two ancestors; `applyTaxToDescendants` skipping a descendant the treatment does not fit |
| Budgets | effective budget group: explicit line, inherited, income mark ignored; the Health Score and 50/30/20 totals equal before and after for a user with no marks |
| Tax Summary | the section 9 table row for row, the tax-advantaged rows through a whole transfer and a split's transfer line; a split transaction with two tax categories; a foreign-currency row with no rate (excluded whole, named); a tax year starting 6 April; receipt coverage with one attachment on a split parent |
| Money import | the 10.1 facts as fixture-wide tests (lConcept in the table, lType 0-3, TXSRC resolving); kasko-derived row builders for TAX_PAID and copy; German fixture: 21 neutral lines and no catalogue lookups; the Spanish fixture's lcid with no catalogue |
| Search and reports | `group:` contains and exact, split-category match; CATEGORY_GROUP group-by totals equal the category totals summed |
| Frontend | category form field visibility by type and tick state; create-new group, form and line; the forms manager; the Tax Summary drill hrefs |

## 13. Open questions (as answered)

1. **TAX_PAID** is kept as a sixth treatment, beyond the five Ken agreed to, so withholding and instalments have a home and the report can show tax paid (section 6, section 10.2).
2. **A budget line cannot opt out** to "no group" when its category is marked. As built, a line with no group of its own always inherits the category's effective mark (`backend/src/budgets/effective-budget-group.util.ts`); to leave the mark, set the line to another group.
3. **Canadian line numbers** are imported in the five-digit form CRA has used since 2019: a three-digit 1998 T1 line gains "00" (104 becomes 10400), and Money's own number stays in `external_ref` (`backend/src/import/mny/model/money-tax-lines.ts`).
4. **Catalogue provenance.** Decided (Ken, 2026-12-11): replace. The names in the embedded catalogue are written from the public IRS and CRA form lines; refnum, form and line number remain the measured facts.
5. **German, Spanish and other editions** have no catalogue and take neutral lines (section 10.4). A German catalogue stays a follow-up that needs the German Money tax table file from the #2975 reporter.
6. **Income id 32771** (Mid-Term or Long-Term Cap Gains) is mapped to Long-Term Cap Gains and flagged as an assumption in `backend/src/import/mny/model/money-category-groups.ts`. Ken can confirm it by setting a test category in Money.
7. **Money's `DATEV` and `EINUEB` columns** in German files (accounting codes and the EÜR mapping) are out of scope and are not read.

## 14. Scope cuts

- "Assign cash flow transactions" (Ken).
- Starter tax-form sets (Ken). Import and user-built only.
- TXF file export, and a per-transaction or per-split tax override.
- Money budgets (`BGT`, `BGT_BKT`, `BGT_ITM`) and Money's category `grfFlags` (values 0, 1 and 2 observed; meaning unknown, not shown in the dialog).

## 15. Follow-ups

Every task of the retired task list is built. What remains open:

**Decided, scheduled for later**

**Built after the plan was retired**

- **Tax form lines that require tags** (issue #3021). A person may want a category counted on one of its tax form lines only when the transaction also carries a tag ("Medical" on the medical expenses line only when tagged "Family"). Decided 2026-12-13 (Ken, on the issue): the tags are per link, in `category_tax_line_tags` (section 5), set from the category form's tax line rows and from Tools > Taxes > Tax forms & lines, where each line lists the categories on it with the same picker; a line requires any of its tags, matched on the transaction or, for a split line, on the line itself (the report tag filter's rule); an investment posting carries its settlement row's and split line's tags, and a transfer leg only its own (as the register's tag filter reads it, so a drill shows the same rows). The Tax Summary counts a row on a link only when the link requires no tag or the row carries one of its tags; each admitted row still counts once per form and once per section. A row no link of its category admits is left out of every figure before any conversion (so it cannot withhold its category's currency group for want of a rate, INV-FX-001) and counted in `untaggedRowCount`, which the assistant names with what to change; the report shows no note for it (removed on review of #3035), only the empty-state title when nothing counts. Each category under a line names the tags its link requires (`requiredTagIds`, `requiredTagNames`, the badge "Only when tagged", a CSV column, and `requiredTags` in the LLM shape); a register drill carries them as the tag filter, and a line whose categories require different tags offers no drill, since one filter cannot say "this category when tagged X, or that one". Deleting a tag removes it from every link that requires it, after the delete dialog (and the AI and MCP delete cards) name how many; a link left with none counts every row again, and undoing the delete requires the tag again of the links still there. The assistant and the MCP server read and change a category's lines and their tags through `manage_category_tax_lines`, one confirmation card whose descriptor signs the lines it read and the lines it leaves; confirm writes through the category update, which refuses (409) when the stored lines are no longer the ones the card read. Rejected: tags on the category as a whole or on a tax form line for every category (the requirement is about one category on one line), all-of matching (any-of is the register's tag filter), and refusing a tag delete while a link requires it.
- **Tax form lines that count some payees** (issue #3044). A person may want a category counted on a line only for some payees, or for every payee except some, the way the Transactions page's payee filter offers "All payees except". Decided 2026-12-14 (Ken, on the issue): the rule is per link, in `category_tax_line_payees` (section 5), one list with a mode (`any`, `only`, `except`), set from the same places as the tags (the category form's tax line rows, Tools > Taxes > Tax forms & lines, and `manage_category_tax_lines`). A line with tags and a payee rule counts a row only when both admit it. A split line takes its transaction's payee and an investment posting its settlement row's; a row with no payee is left out under `only` and kept under `except`. A row no link of its category admits is dropped before conversion like an untagged one and counted in the same `untaggedRowCount` (the field keeps its name). Each category under a line carries `payeeMode`, `payeeIds` and `payeeNames` (a badge, a CSV column, `payeeMode` and `payees` in the LLM shape), and a register drill carries them as the payee filter (`payeeIds` or `excludePayeeIds`), offered only when every category under the line has the same tag and payee rule. Two links of one category that land on one line (a line deleted from under one of them) count a row either admits; when their payee rules differ no single rule states that, so the category is `mixedRules` (a badge, the CSV column, `mixedRules` in the LLM shape), names no tag or payee rule, and offers no drill. Deleting a payee a link names is refused while the link names it (the payee delete's in-use check, kind `categoryTaxLines`, linking to Tax forms & lines), rather than widening the line silently as the issue's discussion first proposed: every other payee reference in this codebase refuses the delete, and widening an `only` list to every payee would change a tax figure without the person seeing it. Merging payees moves the references. Rejected: one list per category, and separate include and exclude lists on one link.

- **A category on several tax form lines** (issue #3016). A Money file links one category to several lines (`TXSRC` holds a row per link, and the import used to keep only the lowest `htxsrc`), and a person may report one category on more than one line. Decided: each link is a form, an optional line of that form and an optional copy, in `category_tax_lines` (section 5); treatment and percentage stay on the category (until issue #3047, below). The category form edits the links as a list of rows. The Tax Summary lists the category under each of its lines, and every node counts it at most once: a form holding two of its lines adds it once, and a section adds it once however many forms it is on, so a section's figure is not the sum of its forms' when a category sits on more than one. A category none of whose forms resolves goes to the Unassigned bucket. Deleting a line now deletes the links naming it, where it used to leave the category on the form alone. The Money import carries every `TXSRC` link (the first decides the treatment) and no longer raises `duplicateCategoryTaxLine`; the QIF import adds its one `R` line only to a category with none. The LLM shape's `tax` carries `lines: [{ form, line, copy }]`. Undo reads both the list and the single link a snapshot from before the change holds, and a backup without the table restores each category's one link as a row (`restore-legacy-normalizations.ts`). The three superseded columns are dropped by a later release (expand, then contract); until then every replace mirrors the first link into them, so the previous release still shows it during a rollout or after a rollback. An edit the previous release makes during the rollout lands only in those columns and is not seen by this release.

- **A treatment per tax form line** (issue #3047). A category may be treated differently on each form it is reported on. Decided 2026-12-14 (Ken, on the issue): each link carries its own `tax_treatment` and `tax_percentage` (section 5), backfilled from the category, under CT-1 and CT-3 per link; null on a link means it follows the category's own treatment and percentage, so a link written by the previous release, an old backup or a legacy restore keeps its meaning. The category's own treatment and percentage stay and are shown in the category form only while it has no lines; a new row starts from them, and the Treatment and Percentage fields sit on each row after the form and line. A write that leaves a link's treatment absent keeps the stored link's (same form, line and copy), and a new link takes the category's, so an older client or a confirmation card read before this release changes nothing it did not show; `expectedTaxLines` is compared the same way. A type-changing move clears the link treatments that no longer fit, and `applyTaxToDescendants` skips a descendant any line's treatment does not fit. The Tax Summary places the category under each line in the section of that line's treatment, counts it once per section and once per form, claims each line at its own percentage, and a section or form claims at the first admitting line's percentage in link order. CT-7 is applied under each line's treatment: the read returns both accounts' tax-advantaged flags for a transfer leg, a deductible or credit line refuses a withdrawal and a transfer into an unflagged account, another line of the category may still count it, and a transfer a deductible or credit line left out for want of a flagged destination is counted in `uncountedTransferCount` even then. A percentage sent without a treatment claims under the one the line keeps (the category's, on a line following it). The category form loads a line following its category with "Same as the category (X)" chosen, so an unedited save leaves it following. A move clears the line treatments the new type does not take, the response names each category whose lines lost one (`clearedValues` field `taxLineTreatment`), the card shows them cleared, a line added beside the move starts from the category's treatment as the move leaves it, and the undo writes a descendant's cleared line treatment back to the same form, line and copy. The Categories list shows each distinct treatment. Tax forms & lines writes the chosen treatment onto that line's links ("Keep each category's treatment on this line" leaves them). `manage_categories` (`taxLines`, `addTaxLines`) and `manage_category_tax_lines` take an optional `taxTreatment` and `taxPercentage` per line, and the confirmation card shows the line's treatment before and after, and the assistant's category list gives each line's treatment and percentage; an added line's percentage without its treatment is refused, and on `manage_category_tax_lines` a percentage alone on a line that follows its category claims under the category's treatment; the MCP tools-list caps were raised by the measured bytes. The Money and QIF imports and the demo seed write the category's treatment onto its links. Rejected: dropping the category's treatment (an untaxed-line category and every older writer need it) and a category-level percentage override per line without a treatment.

- **CT-7 and withdrawals** (issue #3002). The Tax Summary counted any outgoing transfer leg under a tax-included category, so an RRSP withdrawal categorised under "RRSP contributions" counted as deductible. Decided 2026-12-12 (Ken): a tax-advantaged account flag, `accounts.is_tax_advantaged`, like Money's tax-deferred account setting, set in the account form on every type that holds money. A DEDUCTIBLE or CREDIT transfer counts only from an unflagged account into a flagged one of the owner's. Rejected: an account-type heuristic (an HSA or RESP held as a savings account, and RRSP-to-TFSA moves) and a per-category account link (set up per category, and the Money import cannot fill it). A **cross-owner transfer** (the other account belongs to someone else, and may not be visible under row-level security) is not counted and is counted in `uncountedTransferCount`: the owner's ledger cannot see whether the money reached a tax-advantaged account. TAXABLE_INCOME, NON_TAXABLE_INCOME, TAX_PAID and INFORMATIONAL keep the outgoing-leg rule. The demo RRSP is flagged. The Money import does not set the flag: `ACCT.fTaxRel` and `ACCT.fRetirement` exist in every edition measured but are false on every fixture row, so which one is Money's tax-deferred setting is unmeasured (`docs/ms-money-data-model.md`, "ACCT").

- **Canadian refnums for QIF.** QIF import resolves a refnum against the combined US and Canada catalogue; the two ranges do not overlap, so no locale is needed.
- **Drill-down from Income vs Expenses group rows** (`group:="Name"`, or `-group:*` for No group), and from a custom report saved with several groups, through the transaction search's value list `group:="A"|"B"` (`docs/specs/advanced-search.md` section 4.1).
- **The verification-contract cells** for INV-CATEGORY-005, -008, -010 (source scans) and -011 (delegate reads under enforced RLS).
- **A live group filter.** A saved report filter that names only deleted groups no longer counts as group-filtered anywhere (`categoryGroupFilterOf`).
- **Owner-only deletes.** A RESTRICTIVE `<table>_owner_delete` policy on the three new tables, and on every other table with a delegation read arm, stops a delegate's session deleting the owner's rows (migration `20261212144756`).
- **Demo data and pictures.** The demo user has groups, marks, abbreviations and T1 General lines; the user guide's category, tax, budget, settings, report and search pictures were retaken from it, with new ones for Tax forms & lines, Suggest tax categories, Manage category groups and the Tax Summary.

**Not built**

- **A drill from a custom report whose filter mixes No group with named groups.** The value list cannot say "no group", so the drill stays withheld with its note.
- **`-group:*` on a split with grouped and ungrouped lines.** The negation works per transaction, so such a split drops out of the No group drill though the report counts its ungrouped line.
- **The built-in group filter on Income vs Expenses month and bar drills and on Spending's category drill.** With value lists those drills could now carry it.
- **A German tax catalogue** (question 5), if the #2975 reporter can share the table file.
