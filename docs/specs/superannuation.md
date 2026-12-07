# Australian superannuation

Status: implemented (first cut). Code: `backend/src/superannuation/`, `frontend/src/app/taxes/superannuation/`, migration `database/migrations/20261206225249_superannuation.sql`.

## 1. What it is for

An Australian reader holds part of their wealth in one or more superannuation funds. Super is an investment account with three things an ordinary brokerage does not have:

- **Contribution caps.** Concessional (before-tax) contributions and non-concessional (after-tax) contributions are each capped per year; going over costs tax. The reader needs to see, during the year, how much room is left across all their funds.
- **Money the fund takes out.** Administration fees, insurance premiums and the 15% contributions tax are deducted inside the fund, never through the reader's bank.
- **Preservation.** The balance cannot be withdrawn until the member meets a condition of release.

## 2. What a fund is

A super fund is an existing investment account (the brokerage half of a cash/brokerage pair, or a standalone investment account) with a `superannuation_funds` row. It is not a new `account_type`: every holding, price, valuation, register and net-worth path already handles `INVESTMENT`, and a new type would have to be taught to each of them. The linked cash half of a pair belongs to the same fund; marking the cash half marks its brokerage (`resolveFundAccountId`).

The row carries `preservation_date`: the date the reader says the member meets a condition of release (usually preservation age, 60 for anyone born after 30 June 1964, plus retirement). Nullable: the app does not ask for a date of birth, and `null` reads as "not said", never as "accessible".

## 3. Settings (all owner-set)

`superannuation_settings`, one row per owner, holds:

| Field | Meaning | Default before the first save |
|---|---|---|
| `concessional_cap` | yearly concessional cap | 32,500 (2026-27) |
| `non_concessional_cap` | yearly non-concessional cap | 130,000 (2026-27) |
| `currency_code` | the caps' currency | the reader's default currency |
| `employer_category_id` | employer contributions (SG) | none |
| `salary_sacrifice_category_id` | salary sacrifice | none |
| `personal_concessional_category_id` | personal contributions claimed as a deduction | none |
| `non_concessional_category_id` | after-tax personal or spouse contributions | none |
| `fees_category_id` | fund fees | none |
| `insurance_category_id` | insurance premiums | none |
| `tax_category_id` | contributions tax and other tax the fund deducts | none |

The caps are defaults, not constants: the reader updates them when the law changes. One category cannot mark two roles (it would be counted twice). Deleting a category clears the role (`ON DELETE SET NULL`, policy `clear` in `CATEGORY_REFERENCES`); the ledger rows keep their category.

## 4. The year

A superannuation year runs 1 July to 30 June and is named by the year it ends in (2027 is 2026-27). This is fixed by law, so it does not follow any reporting-year preference: `superannuation-year.ts`.

## 5. The summary

For one year, per fund, over both halves of the fund, excluding VOID rows:

- each role's total is the signed sum of the rows carrying its category, a whole row or a category split line, netted within the role (a refund reduces it). A deduction is read as the cost it is (rows are negative, the total is positive).
- concessional = employer + salary sacrifice + personal concessional; non-concessional = the non-concessional role; deductions = fees + insurance + tax.
- **Uncategorised transfers in**: money transferred in from an account outside every fund, with no category. It may be a contribution whose kind the reader has not said, so it is reported with its count and never counted towards a cap. A transfer between the halves of a fund, or between two funds (a rollover), is not a contribution.

Across funds, each cap's `total` sums the funds in the caps' currency. A fund in another currency that holds a non-zero amount makes `total` and `remaining` `null`, with `knownSubtotal` holding what could be added and `excludedAccountIds` naming the funds left out (convert before summing; a subtotal is not a total). `remaining = cap - total` is negative once over.

### Worked example (2026-27, caps 32,500 / 130,000, AUD)

| Row in the fund | Category | Amount |
|---|---|---|
| Employer deposit x 12 | Super: Employer | +1,500 each |
| Salary sacrifice x 12 | Super: Salary sacrifice | +500 each |
| Admin fee x 12 | Super: Fees | -10 each |
| Insurance x 12 | Super: Insurance | -40 each |
| Transfer from savings | none | +5,000 |

Concessional 24,000, remaining 8,500. Non-concessional 0, remaining 130,000. Deductions 600. Uncategorised transfers in: 1 row, 5,000 (the reader is prompted to categorise it).

## 6. API

`GET|PUT /superannuation/settings`, `GET /superannuation/funds`, `PUT|DELETE /superannuation/funds/:accountId`, `GET /superannuation/summary?financialYear=YYYY`. Owner-only (delegates are refused by the global guard's default). Every write's checks (account ownership and type, category ownership, currency) run inside the writing transaction; the unique indexes on `superannuation_settings.user_id` and `superannuation_funds.account_id` make each upsert one row.

## 7. Not in this cut

- Per-year cap history (a cap row per year, as payroll deduction periods do). Today one pair of caps applies to whichever year is viewed.
- Carry-forward of unused concessional cap and the non-concessional bring-forward rule; both depend on total super balance.
- Division 293 tax, the transfer balance cap, pension phase, and an SG-rate check against salary (needs a salary source the app does not model).
- Earnings as their own figure: the fund's investment result is already the existing portfolio performance on the account.
- Fees recorded as investment charge lines (`investment_transaction_charges`) rather than cash rows.
- Assistant and MCP tools for super.

## 8. Tests

`superannuation-year.spec.ts` (year boundaries), `superannuation-summary.spec.ts` (the worked example, signs, VOID handled in SQL, foreign-currency fund, zero in a foreign fund, unconfigured roles), `superannuation.service.spec.ts` (refusals before any write, pair normalisation, defaults).
