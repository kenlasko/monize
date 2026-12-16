# Retirement accounts (Tools, Taxes)

Specification of retirement accounts: a section under Taxes that holds a
plan's contribution settings (the yearly maximum, the window contributions
count in), ties the contributions to a tax line, makes the Tax Summary report
them in the plan's own year when it is not the tax year, says what counts as a
contribution and which account it lands in, and shows contributions against
the maximum with the room left. Approved directly by the maintainer on
2026-12-14, with every section 15 choice confirmed as written, it shipped on
2026-12-15 (section 13): `backend/src/retirement-plans/`,
the Retirement Accounts page (route /taxes/retirement-accounts), the plan rows
of the Tax Summary, and the invariants `INV-RETIRE-001` to `INV-RETIRE-006` in
`docs/system-invariants.md`, which are RA-1 to RA-6 here. The plan is retired
and this document is kept as the specification the code is held to.

The reference case is a Canadian RRSP, whose contributions count for tax year
N from the day after the previous deadline to 60 days after the end of N,
moved to the next business day when that falls on a weekend.

Several rules come from the superannuation feature of the fork
`zBeagles/monize-Aus-PC` (its `docs/specs/superannuation.md`, read at commit
`97f6fab93`): contribution kinds that feed more than one limit, a plan as a
marker on existing accounts, unmatched transfers reported and never counted,
and a total that is unknown rather than short when a currency cannot be
converted. Section 15 lists the choices this document makes beyond the
request, all confirmed.

Read first: `docs/specs/category-tax-groups.md` (tax treatment, tax form
lines, the tax year, CT-7 and `accounts.is_tax_advantaged`),
`docs/specs/transfer-categories.md` (a transfer can carry a category),
`docs/specs/payroll-deductions.md` (the first Taxes tool, and figures kept per
period), `docs/financial-semantics.md` section 2.

## 1. Goal

- A third tool under Tools, Taxes: **Retirement Accounts** (route
  `/taxes/retirement-accounts`), listed on the Taxes landing page beside
  Payroll Deductions and Tax forms & lines.
- A **plan** is one person's contribution room in one scheme: "Ken's RRSP",
  "Spousal RRSP", "TFSA", a 401(k), an Australian super fund. It names its
  holder, its currency, the accounts contributions land in (each with the
  dates it was in use), the deadline that closes each year's contribution
  window, one or more **limits**, and one or more **contribution kinds**.
- A **limit** is a yearly maximum the user enters for each year (it differs
  per person and per year). A simple plan has one. A plan with two caps
  (concessional and non-concessional super, employee deferral and overall
  401(k)) has two.
- A **kind** says which ledger rows are contributions of that kind (by
  category, by payee, by both, or any transfer in), which limit they use up,
  and which tax treatment and tax form line they are reported on.
- The page shows, per plan and year: the window, each kind's total, each
  limit's maximum, what was contributed against it, and the room left (or how
  far over). It lists every year from the first contribution to the current
  one, and any other year the user entered a limit figure for. A year over its
  limit shows no warning mark: the bar's color and note say so.
- Money that arrived in a plan account by transfer and matched no kind is
  listed with its count and amount, so the user can give it a category or a
  payee. It is never counted.
- The **Tax Summary** reports a kind's contributions for tax year N from the
  plan's window for N, not from the tax year's dates, and says so beside the
  figure.
- A plan **never alters a ledger row**. It is read; the ledger is only read.

## 2. What exists, and what this composes

| Need | Existing piece | Notes |
|---|---|---|
| The Taxes section | `frontend/src/app/taxes/page.tsx`, `/taxes/payroll-deductions`, `/taxes/forms` | The landing page gains one entry. |
| Tax form lines | `tax_forms`, `tax_form_lines`, the `(form, line, copy)` shape of `category_tax_lines` | A kind carries one such link. |
| Tax treatment | `categories.tax_treatment`; a transfer category may be DEDUCTIBLE, CREDIT or INFORMATIONAL | A kind takes the same three values. |
| The tax year | `user_preferences.tax_year_start_month` / `_day`, `taxYearRange` in `backend/src/built-in-reports/tax-year.ts` | A plan year is named by the tax year it is claimed in. |
| The Tax Summary | `getTaxSummary`, `tax-summary-query.ts`, `tax-summary-sections.ts`; sections by treatment, then form and copy, then line, then category | Section 8 adds plan nodes and removes the rows they count from the category read. |
| RRSP contributions today | A transfer category marked DEDUCTIBLE, counted on the outgoing leg into an `is_tax_advantaged` account, by transaction date (CT-7) | Unchanged for anyone with no plan. |
| The rows | `transactions` (`payee_id`, `category_id`, `is_transfer`, `linked_transaction_id`), `transaction_splits` | Read only. |
| An investment account | An `INVESTMENT_BROKERAGE` account and its linked `INVESTMENT_CASH` account, shown as one | A plan account names the pair; contributions land in the cash half. |
| Conversion | `ReportCurrencyService.buildConverter`, INV-FX-001 | An amount with no rate is unknown, never unconverted. |
| Figures kept per year | `payroll_deduction_rule_periods` | The same idea, with one difference: a year with no figure is unknown, not carried (decision 6). |

## 3. Product decisions

1. **A plan is settings over existing accounts, not an account type.** Every
   balance, holding and net-worth path already handles the accounts; the plan
   only says they belong together. A plan account row names an account and an
   optional `valid_from` and `valid_to`, so a plan that moved institutions
   keeps one history. Naming either half of an investment pair names the
   pair. An account is in at most one plan on any date.
2. **The plan has a holder and a currency.** The holder is a free-text label
   ("Ken", "Alex"): Monize has no person record, and the room belongs to a
   person, not to an account (a spousal RRSP uses the contributor's room, so
   it is its own plan). Limits and every figure on the page are in the plan's
   currency.
3. **A plan year is named by the tax year it is claimed in, and closed by a
   deadline.** The plan stores a default deadline as a month, a day and
   whether it falls in the tax year's calendar year or the one after
   (`deadline_year_offset` 0 or 1). A year may store its own deadline, which
   is how a weekend or a leap year is handled. The window of year N runs from
   the day after the deadline of N-1 through the deadline of N, so windows
   never overlap and never leave a gap. The defaults, 31 December and offset
   0, make the window the calendar year. An RRSP is 1 March, offset 1; an
   Australian fund under a 1 July tax year is 30 June, offset 1.
4. **The app suggests a deadline, and stores only what the user enters.**
   When a year's default deadline falls on a Saturday or Sunday the year's
   form offers the following Monday. It knows no public holidays and no
   jurisdiction's rule, so it never moves a deadline by itself.
5. **A contribution belongs to the plan year whose window holds its date.**
   No row is assigned to a year by hand in this cut (section 14).
6. **A limit is entered per year, and a year with none is unknown.** The
   figure is personal and changes yearly, so last year's is not carried
   forward: the page reads "Not entered" and shows no room. Each limit says
   how to read its figures (`room_mode`):
   - `TOTAL` (default): the figure is all the room the year has, as an RRSP
     deduction limit on a notice of assessment is, already including what was
     unused before. Room is the figure less the year's contributions.
   - `CUMULATIVE`: the figure is the year's new room and unused room carries
     forward, as with a TFSA. Room is the sum of the figures from the first
     entered year through this one, less the contributions over the same
     years. A year in that span with no figure makes the room unknown, and
     the page names the missing years.
7. **A kind matches rows by category, payee, both, or any transfer in.** A
   kind names an optional category (it or any descendant), an optional payee
   and `match_transfers_in`. With a category and a payee, a row must carry
   both. `match_transfers_in` alone matches every transfer into a plan
   account from outside the plan, for the user who never categorises them. At
   least one of the three is set. Kinds are ordered, and a row counts in the
   first kind it matches.
8. **Only rows in a plan account count, and money leaving lowers the total.**
   A candidate row is a non-VOID row in a plan account, dated within that
   account's `valid_from`/`valid_to`, that is not the cash side of an
   investment transaction, and is one of:
   - the plan account's leg of a transfer whose other account is not in the
     same plan on that date, money in or out (a split's transfer line reads as
     the row it creates);
   - an ordinary row, or a split's category line, that is not a transfer (an
     employer's deposit entered directly; a negative one is a reversal and
     nets within its kind).

   A transfer between two accounts of one plan is internal and never a
   candidate. A transfer out that carries the kind's category or payee counts
   as a negative amount, so the kind's total is the total its register link
   shows; a kind with `match_transfers_in` takes money in only. A withdrawal
   that should not touch the year's contributions is kept out by its own
   category, or by that switch. (Until 2026-12-15 a transfer out never
   counted; the maintainer changed the rule after using it.) A transfer in
   from another plan's account is a candidate like any other: moving RRSP
   money into a TFSA uses TFSA room. So is one from an account of the same
   plan dated outside that account's dates in the plan (both confirmed by the
   maintainer, 2026-12-15).
9. **A kind says which limit it uses, or none.** Employer and personal
   contributions can use one limit; fees a fund deducts can be tracked as a
   kind that uses none. Its total is still shown.
10. **A kind carries its own tax line.** An optional treatment (DEDUCTIBLE,
    CREDIT or INFORMATIONAL) with an optional form, line of that form and
    copy. A kind with no treatment is left to its rows' categories, exactly as
    today. The tax line is on the kind and not the plan because one plan's
    kinds differ: a personal contribution is the holder's deduction, an
    employer's is not.
11. **Unmatched transfers in are reported, never counted.** A candidate
    transfer leg that matches no kind appears under the plan's table with the
    year's count and amount and a link to the register. An ordinary deposit
    that matches no kind (interest, a dividend) is not listed: it is not a
    contribution.
12. **Figures convert, and an unknown amount withholds the total.** A row in
    an account of another currency converts to the plan's at the row's date,
    by the converter the reports use. A row with no rate makes the kind's and
    the limit's `total` and `remaining` `null`, with `knownTotal` beside them
    and the currency named (INV-FX-001). The fork left such a fund out with no
    conversion; this follows the Tax Summary instead, so the two agree.
13. **The page is owner-only.** The Tools entry is hidden while acting as a
    delegate and every route is owner-only by the global delegate guard's
    default, as Payroll Deductions is. Also like payroll deductions, the
    routes accept a personal access token (`@AllowPat()`). A delegate cannot
    change a plan by deleting what it uses either: a delegate's delete of a
    category, payee, tax form or line that any kind names is refused (403,
    "used by the owner's retirement plans", no count), and the tax form lists
    give a delegate no `retirementKindCount` (section 6.4).

## 4. Definitions

- **Deadline of year N**: the year's stored deadline when it has one, else
  the plan's default month and day in calendar year N + `deadline_year_offset`,
  the day clamped to the month's length.
- **Window of year N**: the day after the deadline of N-1 through the
  deadline of N, both inclusive.
- **Plan year of a date**: the N whose window holds it.
- **Aligned**: a window whose dates equal `taxYearRange(N)` for the owner's
  tax year start. The Tax Summary names the window only when it is not.
- **Counted**: the signed sum of a kind's rows in a window, in the plan's
  currency.
- **Used**: for a limit, the sum of the counted figures of the kinds that
  name it.
- **Remaining**: the limit's room (decision 6) less what was used; negative
  once over.

## 5. Invariants (spec-local IDs)

Each needs a catalog entry in `docs/system-invariants.md` and a
`docs/verification-contract.md` matrix row when built.

| ID | Statement | Mechanism |
|---|---|---|
| RA-1 | The module never writes the ledger. | It reads `transactions` and `transaction_splits` and writes only the section 6 tables; a source guard as `payroll-deductions.guard.spec.ts`. |
| RA-2 | A ledger row counts at most once: in one plan, one kind and one plan year. | An account is in one plan per date (service check under the plan lock); kinds are ordered, first match wins; windows partition the calendar (RA-3). |
| RA-3 | A plan's windows are contiguous and never overlap. | The window is derived from two consecutive deadlines; a write is refused unless each deadline is later than the one before it. |
| RA-4 | One surface, one answer. | The page and the Tax Summary read a kind's rows for a year through one function; they differ only in the currency they convert to. |
| RA-5 | A row counted by a kind that has a treatment is in no category's Tax Summary figure, in any tax year. | The category read drops both legs of such a row (section 8). |
| RA-6 | Unknown never reads as zero or as room. | No limit entered, a gap in a `CUMULATIVE` span, or a missing rate gives `null` with the reason; an empty window with everything known is a known zero. |

## 6. Data contract

Six tables. Every one has `id UUID PK`, `user_id UUID NOT NULL -> users ON
DELETE CASCADE`, `created_at`, `updated_at`, a direct RLS policy on
`user_id`, and same-owner composite foreign keys as `category_tax_lines` has.

### 6.1 `retirement_plans`

```
name                  VARCHAR(255) NOT NULL
holder_name           VARCHAR(255) NULL
currency_code         VARCHAR(3)   NOT NULL -> currencies
deadline_month        SMALLINT NOT NULL DEFAULT 12 CHECK (1..12)
deadline_day          SMALLINT NOT NULL DEFAULT 31 CHECK (1..31)
deadline_year_offset  SMALLINT NOT NULL DEFAULT 0  CHECK (IN (0, 1))
UNIQUE (user_id, name)
```

### 6.2 `retirement_plan_accounts`

```
plan_id     UUID NOT NULL -> retirement_plans ON DELETE CASCADE
account_id  UUID NOT NULL -> accounts ON DELETE CASCADE
valid_from  DATE NULL
valid_to    DATE NULL   CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
```

One account's rows never overlap in dates, across every plan of the owner.
An account delete takes the account's rows with it; the delete's undo puts
them back, with their dates, in the plans that still exist, and its redo
records the rows as they are then, dates included, and removes them again,
so the next undo restores those.

### 6.3 `retirement_plan_limits`

```
plan_id    UUID NOT NULL -> retirement_plans ON DELETE CASCADE
name       VARCHAR(255) NOT NULL
position   SMALLINT NOT NULL DEFAULT 0
room_mode  VARCHAR(20) NOT NULL DEFAULT 'TOTAL' CHECK (IN ('TOTAL', 'CUMULATIVE'))
UNIQUE (plan_id, name)
```

A new plan is created with one limit, "Contribution limit".

### 6.4 `retirement_plan_kinds`

```
plan_id             UUID NOT NULL -> retirement_plans ON DELETE CASCADE
name                VARCHAR(255) NOT NULL
position            SMALLINT NOT NULL DEFAULT 0
limit_id            UUID NULL -> retirement_plan_limits ON DELETE SET NULL
category_id         UUID NULL -> categories ON DELETE SET NULL
payee_id            UUID NULL -> payees ON DELETE SET NULL
match_transfers_in  BOOLEAN NOT NULL DEFAULT false
tax_treatment       VARCHAR(20) NULL CHECK (IN ('DEDUCTIBLE', 'CREDIT', 'INFORMATIONAL'))
tax_form_id         UUID NULL -> tax_forms ON DELETE SET NULL
tax_form_line_id    UUID NULL   (a line of tax_form_id, as category_tax_lines holds it)
tax_form_copy       VARCHAR(50) NULL
UNIQUE (plan_id, name)
```

A form, line or copy is set only with a treatment. Deleting a kind's category
or payee clears that matcher and leaves the kind: when nothing is left to
match on, the kind counts nothing and the page marks it "Not tracked". A
category delete that reassigns its rows moves the kind to the target only
when the target had no other subcategory and no transaction or split line
of its own (VOID included) before the move, so the kind counts exactly the rows
that moved; onto any other target it clears it, as a plain delete (or
`uncategorized`) does. A payee merge moves it to the survivor, so the kind
keeps matching. The delete's undo puts the kind back on the restored
category, whether it was moved or cleared; a plain payee delete's undo
likewise puts the kind back on the restored payee. A redo moves or clears
the kinds that name the category or payee at redo time, a kind linked to it
after the undo included, by the same rule, and records those, so the next
undo restores what was there at redo time. Undoing the creation of a
category or payee that a kind names since is refused, as it is while any
other row uses it, because nothing would record the kind it cleared. No
ledger row changes.

Deleting a kind's tax form or line is never silent. A form or line delete
counts the kinds that name it (a form's count includes the kinds on its
lines) beside the categories, under the same form or line row lock
(CONC-011), and every entry point carries both counts: the Tax forms & lines
screen, `DELETE /tax-forms/:id` and `DELETE /tax-forms/:formId/lines/:lineId`,
and `manage_tax_forms` on the assistant and the MCP server. The lists carry
`retirementKindCount` beside `categoryCount`. A delete that any kind or
category names is refused (409, with both counts) without `clearReferences`,
and its confirmation names both counts; the counts it showed come back as
`expectedCategories` and `expectedRetirementKinds` (a card signs
`expectedRetirementKindCount`), and a delete that would clear more of either
is refused before anything is deleted. Confirmed, the foreign keys' `SET NULL`
clear the reference and report `retirementKindsCleared` beside
`categoriesCleared`: a form delete leaves each of its kinds with no form and
no line, keeping its treatment and copy, so the Tax Summary reports it in the
Unassigned bucket (section 8); a line delete leaves the kind on the form
without a line.

All of the above is the owner's. Plans are owner-only (decision 13), so a
delete by an acting delegate (`DELETE /categories/:id`, `/payees/:id`,
`/tax-forms/:id`, `/tax-forms/:formId/lines/:lineId`, each passing
`byDelegate` from the controller) is refused (403,
`errors.retirementPlans.delegateDeleteInUse`, naming no plan and no count)
while any kind names the row, decided inside the delete's own transaction
under the row lock it already takes and before its first write; one no kind
names goes through as before. The tax form lists and a delete's answer carry
no `retirementKindCount` or `retirementKindsCleared` for a delegate, and the
client reads the absent count as unknown, never as 0, and sends no
`expectedRetirementKinds` for it. No other entry point acts as a delegate: the
payee merge and Auto-Merge (which move a kind rather than clear it), the
assistant's confirm and the MCP tools are owner-only.

### 6.5 `retirement_plan_years`

```
plan_id   UUID NOT NULL -> retirement_plans ON DELETE CASCADE
tax_year  SMALLINT NOT NULL CHECK (1900..2100)
deadline  DATE NULL            -- this year's own deadline; NULL uses the plan's default
UNIQUE (plan_id, tax_year)
```

### 6.6 `retirement_plan_limit_years`

```
limit_id  UUID NOT NULL -> retirement_plan_limits ON DELETE CASCADE
tax_year  SMALLINT NOT NULL CHECK (1900..2100)
amount    NUMERIC(24,8) NOT NULL CHECK (>= 0)
UNIQUE (limit_id, tax_year)
```

6.5 and 6.6 are written together by one route.

### 6.7 Routes (`/retirement-plans`, owner-only; a personal access token is accepted)

- `GET /` the plans with their accounts, limits and kinds.
- `POST /`, `PATCH /:id` one plan with its accounts, limits and kinds in one
  request; a sent list replaces the stored one. Every check that refuses
  (ownership, an account already in a plan on overlapping dates, a line that
  is not of its form, a kind with nothing to match on, a limit a kind names
  that is not the plan's) runs before the first write in one `withScopedDb`
  transaction. "Nothing to match on" refuses only a new kind or one whose
  category, payee or `matchTransfersIn` the request changes: a "Not tracked"
  kind resent as stored is accepted, so its plan stays editable. A `PATCH` that changes `currencyCode` is refused (409) when
  any of the plan's limits stores a yearly figure, since the figures are in
  the plan's currency and would change meaning; it is refused under the same
  locks before the first write. A change with no figure stored is allowed,
  and sending the stored currency is not a change.
- `DELETE /:id`.
- `PUT /:id/years/:taxYear` `{ deadline | null, limits: [{ limitId, amount | null }] }`;
  a `null` amount deletes that year's figure, and a deadline not sent or a
  limit not named is left as stored, so the year form sends only what was
  changed. Refused when the deadline breaks RA-3.
- `GET /summary?taxYear=` every plan's summary for the year; `taxYear`
  defaults to the plan year today falls in, per plan.
- `GET /years` (the page) every plan with `currentYear`, the plan year today
  falls in, and `years`, a summary each, newest first: every year from the
  first with a counted contribution through the current one, and a later year
  that has a contribution or an entered figure. One read of the plan's rows
  answers them all. Only the current year's rows fetch a missing rate from the
  provider; an older row with no stored rate makes its figure partial.

### 6.8 Summary (`RetirementPlanSummary`, one per plan and year)

```
planId, name, holderName, currencyCode
taxYear, window: { startDate, endDate, deadline, deadlineIsDefault, aligned }
kinds:  [{ kindId, name, limitId | null, tracked,
           total | null, knownTotal, transactionCount, missingCurrencies }]
limits: [{ limitId, name, roomMode,
           amount | null,              -- this year's entered figure
           room | null,                -- decision 6; null when unknown
           used | null, knownUsed,
           remaining | null,
           missingYears: number[],     -- CUMULATIVE gaps
           missingCurrencies }]        -- no rate, over the years used covers
unmatchedTransfersIn: { count, total | null, knownTotal, missingCurrencies }
projection | null                      -- the current year only, section 16.2
```

`used` is over the years `room` covers: this year for a `TOTAL` limit, and
for a `CUMULATIVE` one every year from the first entered figure through this
one, so `remaining` is always `room - used` (table D's fourth row reads room
21,000, used 13,000, remaining 8,000). A kind's `total` is this year's alone.

### 6.9 The plumbing a new table with these columns needs

- `CATEGORY_REFERENCES` gains `retirement_plan_kinds.category_id` with the
  policy `clear` (as an investment charge line's category:
  `CategoriesService.remove` moves it on a reassign to a target with no
  other subcategory and no row and clears it otherwise, itself, listing the kinds in the delete's undo
  entry); the payee and account reference lists gain theirs.
- `retirement_plans.currency_code` joins the four currency-reference
  functions (`currency_code_in_use_globally` and its siblings), which
  `currency-references.spec.ts` checks against `schema.sql`.
- Portable backup: exported after `tax_form_lines`, `payees` and `accounts`.
  Support backup: names masked, amounts `scale`, dates `keep`.
- Demo clear and the RLS expectations classify the six tables;
  `demo-clear.spec.ts` is not selected by `test:changed`.
- No undo entry for plan writes, as the tax forms and payroll rules have
  none.
- User docs under `website/docs/` and `npm run docs:build`; strings in every
  locale's `taxes.json`.

## 7. The page

- A card per plan: name and holder, then the current plan year, open, with
  "ends in 12 days" inside the last two months of its window.
- Show Other Years adds the rest of `GET /years` to the card, a row per plan
  year, newest first, each starting folded, and a picker at the foot to enter
  the figures of a year before the first contribution. The chevron beside
  Delete shows and hides the other years too. A folded year is one bar per
  limit: used, maximum, remaining or over.
- Next year's figures are entered from a button in the open current year,
  beside its own, until next year has a row on screen.
- A year with a warning carries an amber triangle beside its heading. Its
  tooltip says to expand the year for the details or, once it is open, that
  they are below. Show Other Years carries one while a year it hides has a
  warning. A warning is a limit exceeded or with no figure, a figure
  partial for want of a rate, a kind that is not tracked, or transfers in not
  counted (`planYearHasWarning`, `frontend/src/lib/retirement-plan-warnings.ts`).
- Whether a plan shows its other years, and each year the reader opens or
  folds, stays that way in this browser
  (`frontend/src/store/retirementPlanYearsStore.ts`). Expand All shows and
  opens every year of every plan; Collapse All folds the years and leaves
  which ones are shown.
- An open year adds the window ("3 Mar 2026 to 1 Mar 2027") and a row per kind with its total, the limit it uses and its tax
  line, and a drill to the register (the plan's accounts, the window's dates,
  the kind's category or payee).
- "Not entered" in place of a bar when the year has no figure, with the
  field to enter it. "Not tracked" on a kind that has nothing to match on.
- "Transfers in not counted": the count and amount of decision 11, linking to
  the register.
- The plan form: name, holder, currency, accounts with dates, deadline,
  limits, kinds. A new plan starts with one limit and one kind, so an RRSP is
  a name, an account, a category and a deadline.
- The year form: the deadline (with the weekend suggestion of decision 4)
  and one amount per limit.
- The account picker offers every account that holds money. It does not read
  or set `is_tax_advantaged`; the form notes when a chosen account is not
  flagged, since CT-7 still governs rows no plan counts.

## 8. The Tax Summary

1. **A plan node.** For tax year N, each kind that has a treatment appears in
   that treatment's section under its form, copy and line, beside the
   categories there, as a plan node: the plan's and kind's names, the window
   when it is not aligned, and the kind's counted figure for plan year N
   converted to the report's currency. A kind with no form sits in the
   Unassigned bucket. The claimable figure is the total: a kind has no
   percentage. A node appears only when the kind counted a row in the window,
   as a category with no rows is not listed. A contribution raises the
   section's figure, INFORMATIONAL included, and a reversal or a counted
   transfer out lowers it.
2. **No double count (RA-5).** A row a treated kind counts leaves the category
   read whole, in whatever tax year its date falls: the leg the kind counted
   and the transfer's other leg, which CT-7 would have counted for money in. So a February 2027
   RRSP contribution is in tax year 2026 through the plan and is not in tax
   year 2027 through its category. A category that keeps other
   rows says how many of its transactions the plans report
   (`planTransactionCount`), since its link to the register still lists them.
   A dropped row is in none of the report's
   counts either (`uncountedTransferCount`, `untaggedRowCount`,
   `untrackedCategoryCount`), and the rule holds when a transfer's two legs
   are dated in different tax years.
3. **Rows no plan counts are unchanged.** A kind with no treatment, an account
   in no plan, and a transfer out no kind matches all follow their category and
   CT-7 as today.
4. **Contract.** `TaxSummaryLine` gains `plans: TaxSummaryPlan[]`:
   `{ planId, kindId, name, startDate, endDate, aligned, total, knownTotal,
   claimable, knownClaimable, transactionCount, withAttachmentCount,
   missingCurrencies }`. `plans` is empty on a line no kind reports on. Each
   line, form and section folds a plan node into its figures once. The CSV
   export gains the window's dates as columns. `withAttachmentCount` counts a
   contribution with a receipt on either leg of its transfer. A row with no
   rate withholds the node's `total` and the rest stays in `knownTotal`, as on
   the plan's page, where a category's whole currency group is left out; the
   report's `missingCurrencies` and `excludedCount` include it.
5. **Saying so.** A node that is not aligned reads, for example, "Ken's RRSP:
   Contribution (3 Mar 2026 to 1 Mar 2027)", and the report carries one note
   that these figures follow the plan's contribution window and not the tax
   year.
6. **The assistant and MCP.** `generate_report`'s tax summary returns the
   plan nodes as it returns categories. Plans are the owner's (decision 13),
   so a delegate asking the assistant gets every figure with the plan's name
   replaced by "Retirement plan contribution". Tools that manage plans are a
   follow-up (section 14).

## 9. Truth tables

### A. Deadlines and windows (RRSP: default 1 March, offset 1)

| Tax year | Default deadline | Stored deadline | Window |
|---|---|---|---|
| 2024 | 2025-03-01 (Saturday) | 2025-03-03 | 2024-03-01 to 2025-03-03 |
| 2025 | 2026-03-01 (Sunday) | 2026-03-02 | 2025-03-04 to 2026-03-02 |
| 2026 | 2027-03-01 (Monday) | none | 2026-03-03 to 2027-03-01 |
| 2027 | 2028-03-01 | 2028-02-29 (the 60th day) | 2027-03-02 to 2028-02-29 |

The 2024 window starts the day after 2023's deadline, 2024-02-29.

### B. Plan year of a date (same plan)

| Date | Plan year |
|---|---|
| 2026-03-02 | 2025 (the deadline day) |
| 2026-03-03 | 2026 |
| 2026-12-31 | 2026 |
| 2027-03-01 | 2026 |
| 2027-03-02 | 2027 |

### C. Which rows count (kind: category "RRSP contribution"; plan accounts: RRSP pair, valid from 2020-01-01)

| Row | Counts |
|---|---|
| Transfer chequing to RRSP cash, incoming leg +600, category RRSP contribution | yes, 600 |
| The same transfer's outgoing leg, -600 | no (not in a plan account) |
| Transfer chequing to RRSP cash, +2,000, no category | no; listed under transfers in not counted |
| Transfer RRSP cash to RRSP brokerage, or to a second account of the plan | no (internal) |
| Transfer RRSP cash to chequing, -400, category RRSP contribution | yes, -400; no when the kind is on transfers in only |
| Transfer RRSP cash to chequing, no category | no; not listed |
| Deposit +150 in RRSP cash, not a transfer, category RRSP contribution | yes, 150 |
| Row -150 in RRSP cash, not a transfer, category RRSP contribution | yes, -150 (a reversal) |
| Dividend's cash row in RRSP cash | no (the cash side of an investment transaction) |
| Interest +12 in RRSP cash, category Interest | no; not listed |
| Any of the above, VOID | no |
| Transfer in dated 2019-06-01 (before `valid_from`) | no |
| Split in chequing with a transfer line into RRSP cash, line category RRSP contribution | yes, as the row it creates |

### D. Room

| Mode | Figures entered | Used | Room | Remaining |
|---|---|---|---|---|
| TOTAL | 2026: 18,400 | 2026: 9,900 | 18,400 | 8,500 |
| TOTAL | 2026: 18,400 | 2026: 19,000 | 18,400 | -600 (over) |
| TOTAL | 2026: none | 2026: 9,900 | `null` | `null`, "Not entered" |
| CUMULATIVE | 2024: 7,000; 2025: 7,000; 2026: 7,000 | 3,000; 0; 10,000 | 21,000 | 8,000 |
| CUMULATIVE | 2024: 7,000; 2026: 7,000 | any | `null` | `null`, missing year 2025 |

### E. Tax Summary placement (kind DEDUCTIBLE on form T1, line 20800; category "RRSP contribution" also DEDUCTIBLE on that line)

| Row | Tax year 2026 report | Tax year 2027 report |
|---|---|---|
| Counted contribution dated 2026-02-20 | not shown (plan year 2025) | not shown |
| Counted contribution dated 2026-06-15 | plan node | not shown |
| Counted contribution dated 2027-02-15 | plan node | not shown, in the category or the plan |
| Transfer out of the RRSP dated 2026-07-10, the same category | lowers the plan node | not shown |
| Uncategorised transfer into the RRSP | not shown | not shown |
| The same category on a transfer into a flagged account in no plan, dated 2026-06-15 | under the category (CT-7) | not shown |

## 10. Numerical example

Ken's RRSP, CAD, the deadlines of table A, one limit (TOTAL), one kind
(category "RRSP contribution", DEDUCTIBLE, T1 line 20800). The 2026 figure
from the notice of assessment is 18,400.

| Date | Row | Amount | Plan year |
|---|---|---|---|
| 2026-02-20 | transfer in, categorised | 5,000 | 2025 |
| 2026-03-02 | transfer in, categorised | 1,000 | 2025 |
| 2026-03-03 | transfer in, categorised | 500 | 2026 |
| 2026-04 to 2026-12, monthly | transfer in, categorised | 600 x 9 = 5,400 | 2026 |
| 2026-09-10 | transfer in, no category | 2,000 | not counted |
| 2027-02-15 | transfer in, categorised | 4,000 | 2026 |
| 2027-03-02 | transfer in, categorised | 700 | 2027 |

Plan year 2026: counted 9,900, remaining 8,500, one transfer in not counted
(2,000). The Tax Summary for 2026 shows 9,900 on line 20800 with the window
3 Mar 2026 to 1 Mar 2027. Summed by transaction date, as the category alone
is today, calendar 2026 would read 11,900 and the 4,000 of February 2027
would land in 2027.

## 11. Missing-data policy

- No limit figure for the year: `amount`, `room` and `remaining` are `null`;
  `used` is still shown.
- A gap in a `CUMULATIVE` span: `room` and `remaining` are `null` and
  `missingYears` names the gap.
- A row with no rate into the plan's currency (or, on the Tax Summary, the
  report's): the figures it would be in are `null`, `known*` carry the rest,
  the currency is named.
- A kind with nothing to match on: `tracked` false, total zero, marked "Not
  tracked" so the zero is not read as "no contributions".
- A plan with no accounts: the summary is all zeros and the card says no
  account is set.
- An empty window with everything known: a known zero, never `null`.

## 12. Test matrix

- Pure: deadlines and windows (table A, the clamp, an RA-3 refusal), plan
  year of a date (table B), room in both modes (table D), first-match kind
  order, the weekend suggestion.
- Service: refusals before any write (section 6.7); an account's dates may
  not overlap across plans; naming either half of a pair names the pair;
  deleting a category or payee clears the matcher and the kind reads "Not
  tracked"; a tax form or line delete counts the kinds on it, is refused
  without confirmation or over a stale count, and confirmed leaves each kind
  its treatment.
- Query (integration): table C row for row, a whole transfer and a split's
  transfer line; a row in another currency with and without a rate.
- Tax Summary: table E row for row; a plan node folds into its line, form and
  section once; an aligned plan shows no window; a kind with no treatment
  leaves the report as it was; the category read drops both legs of a counted
  row.
- Guard: RA-1.
- Frontend: the landing entry, the plan and year forms, the list of years,
  "Not entered", "Not tracked", over the limit, the unknown-rate state, the
  transfers-not-counted link; the Tax Summary's plan node, its note and the
  CSV.
- E2E: create an RRSP plan, enter a year, post a contribution in the
  following February, read it on the page and on the earlier year's Tax
  Summary.

## 13. Delivery

| Pull request | What it carried |
|---|---|
| #3050 | Schema, plan CRUD, accounts, references, undo, backup (phase 1) |
| #3051 | The shared row read and the plan year summary (phase 2) |
| #3052 | The Retirement Accounts page, its guide and the demo plan (phase 3) |
| #3066 | Plan rows on the Tax Summary; every plan year listed at once; a kind's payee, category and transfers switch shown together (phase 4) |

A fifth pull request retired the plan, made a transfer out lower a kind's
total (decision 8) and made the card show the current plan year alone until
the others are asked for (section 7).

As built, where the text above left a choice open:

- A plan row is on the Tax Summary only when its kind counted a row in the
  window, and a receipt on either leg of a transfer counts as its receipt.
- A delegate asking the assistant for the Tax Summary sees a plan row under
  "Retirement plan contribution", never the plan's or the kind's name. The
  form copy's label is still shown.
- A withheld plan row counts one per (kind, currency) in the report's
  `excludedCount`, as a category does.

## 14. Not in this cut

- Assigning one contribution to another year, and contributions made but not
  yet deducted (an RRSP contribution in the first 60 days may be claimed in
  either year, or carried).
- Withdrawals that give room back (TFSA), the Home Buyers' Plan and Lifelong
  Learning Plan, a tolerated over-contribution buffer, penalties.
- Carry-forward rules that depend on a balance or expire (Australian
  concessional carry-forward and bring-forward), Division 293, pension phase.
- Contributions in kind (securities transferred in).
- Several categories or payees on one kind; add a second kind on the same
  limit meanwhile.
- A date the plan's money becomes accessible (the fork's preservation date).
  It is worth a column once a planner reads it.
- A reminder before the deadline, or to enter the new year's figure, in the
  manner of `PAYROLL_DEDUCTION_RESET_DUE`.
- Assistant and MCP tools that create or edit plans.
- Import of Money's retirement account settings: `ACCT.fRetirement` is false
  on every row of every fixture.

## 15. Choices made beyond the request (confirmed 2026-12-14)

1. **Limits and kinds as lists.** The request describes one maximum. The
   lists come from the fork's two caps and seven roles. A plan starts with
   one of each, so the simple case costs nothing in the form, but it is two
   more tables. Alternative: one limit and one matcher on the plan.
2. **`TOTAL` or `CUMULATIVE` per limit** (decision 6). "Unused contribution
   room" means different things for an RRSP figure taken from a notice of
   assessment and for a TFSA. Alternative: `TOTAL` only.
3. **The tax line is on the kind, with its own treatment**, and a counted row
   leaves its category's tax figures (decision 10, RA-5). Alternative: the
   plan only shifts the dates of a category's existing tax line, which fails
   when one category feeds two plans (two holders).
4. **Contributions are counted on the plan account's leg** (decision 8), where
   CT-7 counts the outgoing leg. Plan membership is what
   identifies the row, and the amount is already in the account's currency.
5. **A category matches its descendants** (decision 7).
6. **Deadline, not start date** (decision 3). One stored date per year, and
   windows cannot overlap by construction.
7. **A missing year's limit is unknown, not carried** (decision 6), unlike a
   payroll deduction's figures.
8. **Conversion rather than the fork's "leave the foreign fund out"**
   (decision 12).
9. **The holder is free text** (decision 2).

## 16. Projected contributions (issue #3085)

The current plan year shows what the schedules on Bills & Deposits would
still put into the plan before its window ends, on the same bar as what is
already counted, and suggests the amount that would use the rest of the room.

### 16.1 What is projected

- **Which year.** Only the plan year today falls in (`currentYear`); every
  other year's `projection` is `null`. The window is that year's, from its
  start through its deadline, so an occurrence still due from earlier in the
  window counts: it is owed and posts on its own date.
- **Which occurrences.** Every active, non-investment schedule naming a plan
  account (its own account, its transfer's other side, or a transfer line of
  its template or an override), expanded and priced by
  `ScheduledOccurrenceService.expand` (INV-OCCURRENCE-003). An occurrence
  already posted is not an occurrence any more, so nothing is counted twice.
- **Which rows.** `occurrencePlanLegs`
  (`backend/src/retirement-plan-projections/scheduled-plan-legs.ts`) names the
  rows an occurrence would post in a plan account on its due date, as the
  ledger read (section 6, decision 8) would see them once posted: a plain
  transfer's plan-account leg, a deposit or withdrawal booked on a plan
  account, and each transfer line of a split booked outside the plan into a
  plan account (at the received amount the line states, when it states one).
  A transfer between two accounts of the plan, a split booked on a plan
  account and an investment schedule project nothing.
- **Which kind.** Each row is matched with `firstMatchingKind`, the rule a
  posted row is matched by (RA-2), on its category, the schedule's payee and
  whether it is a transfer in. A transfer in no kind counts is listed and
  adds to nothing, as decision 11 lists a posted one.
- **At what rate.** A row in another currency is converted into the plan's at
  the rate a posting today would take (`tx_date` today), as an occurrence is
  priced at what it would post today.

### 16.2 Data contract

`RetirementPlanSummary.projection` (section 6.8), `null` except on the
current year:

```
from, through                          -- the window
kinds:  [{ kindId, projected | null, knownProjected, missingCurrencies }]
limits: [{ limitId, projected | null, knownProjected,
           projectedUsed | null,       -- used + projected
           knownProjectedUsed,
           projectedUsedMissingCurrencies,  -- used rows' and scheduled ones'
           projectedRemaining | null,  -- room - projectedUsed
           missingCurrencies }]
schedules: [{ scheduledTransactionId, name, payeeName, accountId,
              transferAccountId, frequency, planAccountId,
              direction | null,             -- IN | OUT for the plan account
              kindId | null, limitId | null,
              occurrenceCount, nextDueDate, nextAmount | null, nextCurrencyCode,
              total | null, knownTotal, missingCurrencies,
              currentPerOccurrence | null,
              suggestion: { perOccurrence, scheduleAmount, occurrences } | null,
              suggestionReason | null }]
```

A schedule is one entry per kind that counts one of its rows, plus one for
its transfers in no kind counts. `direction` is read from the schedule's first leg in
the window: the sign of its amount when known, else `IN` for a transfer into
the plan account, else `null`. The box names the counterpart account (whichever
of `accountId` and `transferAccountId` is not the plan account) on the side the
direction puts it, so a schedule booked on the plan account reads the same as
one booked on the other. `assembleRetirementPlanProjection`
(`backend/src/retirement-plans/retirement-plan-projection.ts`) folds every
figure through `FxAggregate`.

### 16.3 The suggestion

The amount each remaining occurrence that follows the schedule's own amount
would carry to bring the limit's projected use to its room:

```
(room - used - every other projected row on the limit) / n
```

where `n` counts the schedule's occurrences in the window that post its own
amount (an override stating an amount or its own lines, or an estimate from
the payment history, keeps its figure and sits on the "other" side). It is
rounded down at the plan currency's places so the year never goes over, and
`scheduleAmount` is that figure signed as the schedule stores it (a transfer
into the plan from the schedule's account is negative). Accepting it writes
that one field through `PATCH /scheduled-transactions/:id`; the plans module
still writes no schedule (RA-1).

There is none, with the reason, when the schedule's rows go to no kind
(`NOT_COUNTED`), its amount is not one figure in the plan's currency (a split
line, a foreign-currency entry, an estimate: `NOT_EDITABLE`), it takes money
out of the plan, which filling the room would turn around (`TAKES_OUT`), its
kind has no
limit (`NO_LIMIT`), the room or what is used is unknown (`ROOM_UNKNOWN`),
another row on the limit is unknown (`PROJECTION_UNKNOWN`), every remaining
occurrence states its own amount (`ALL_OVERRIDDEN`), or nothing is left
(`NO_ROOM`).

### 16.4 Missing data

- An occurrence whose amount is unknown, or a row with no rate into the
  plan's currency: the figures it reaches are `null`, `known*` carry the rest,
  a missing rate names its currency (RA-6).
- No figure for the year: `projectedRemaining` is `null`; `projectedUsed` is
  still shown.
- No schedule: the projection is a known zero and the box says nothing is
  scheduled.

### 16.5 Numerical example

RRSP, room 18,000, 6,000 already counted, a monthly transfer of 500 from
chequing with seven occurrences left in the window: projected 3,500,
projected use 9,500, projected remaining 8,500. The suggestion is
(18,000 - 6,000) / 7 = 1,714.285..., so 1,714.28 a month and a schedule
amount of -1,714.28. A second schedule of 1,000 on the same limit lowers it
to 11,000 / 7 = 1,571.42.

### 16.6 The page and the widget

- The bar of each limit adds the projected part after what is used, in a
  lighter shade, and a line under it: projected use by the window's end and
  what would be left or over. The Retirement Plans widget shows the same bar.
- The open current year sets "Contributions by kind" and "Scheduled
  contributions" side by side, each half the width on a wide screen and
  stacked on a narrow one. The second lists each schedule: its name, the
  accounts, how often, the next occurrence and its amount, the occurrences
  left and their total, the kind it counts in, and an Edit button that opens
  the schedule form over the page. The suggestion is a button that writes the
  amount; a reason is shown in its place when there is none.
- Saving the schedule, from the form or the suggestion, reloads the plan
  years, so the bar and the box show the result without leaving the page.

### 16.7 Test matrix

- Pure: every row shape of 16.1 (`scheduled-plan-legs.spec.ts`); the fold,
  the example of 16.5, each suggestion reason and the missing-data cases
  (`retirement-plan-projection.spec.ts`).
- Service: the candidate read and the expansion window
  (`retirement-plan-projections.service.spec.ts`); the projection on the
  current year alone and the kind match (`retirement-plan-summaries.spec.ts`).
- Frontend: the projected bar and its captions, the scheduled contributions
  box, Edit, the suggestion and the reload, the widget's bar.
