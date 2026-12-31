# Term deposits and GICs

Specification for a term deposit's contract terms, its interest figures, its
maturity reminders and the recording of its payout or renewal. Raised by
discussion #3223 and issue #3394, and approved there on 2026-12-30 on condition
that it suits other countries' versions of a GIC. Background, decisions and the
split of the work are in
[`docs/future-plans/gic-support.md`](../future-plans/gic-support.md); the section
numbers follow on from it.

A deposit is **security-held** (a position in an investment account) or
**account-held** (a bank account that is the deposit).

## 4. Data

One new table, `term_deposits`. One row is one contractual term.

| Column | Type | Rule |
|---|---|---|
| `id`, `user_id`, timestamps | | `user_id` is the owner. |
| `security_id` | `UUID`, null | Security-held. `ON DELETE CASCADE`. At most one row per security. |
| `account_id` | `UUID`, null | Account-held. `ON DELETE CASCADE`. An account may have several rows, one per term. |
| `previous_id` | `UUID`, null | The term this one renews. `ON DELETE SET NULL`. A term may have several successors: one GIC held in two accounts can renew twice, and a deposit can be split. Joining two deposits into one records only one predecessor. |
| `contract_number` | `VARCHAR(100)`, null | As the institution prints it. |
| `principal` | `NUMERIC(24,8)`, null | Account-held only, above 0. The original contractual principal. |
| `closed_on` | `DATE`, null | Account-held only, not before the issue date. The day the deposit was paid out or renewed, set by the person or by the renewal step. |
| `annual_rate` | `NUMERIC(8,4)`, null | Percent: 3.3000 is 3.3%. From 0 to 1000, because rates above 100% exist where inflation is high. |
| `issue_date` | `DATE`, null | First day that earns interest. |
| `maturity_date` | `DATE`, null | After the issue date. This day earns nothing. |
| `payment_frequency` | `VARCHAR(12)`, null | How often the contract pays interest: `MONTHLY`, `QUARTERLY`, `SEMI_ANNUAL`, `ANNUAL`, `AT_MATURITY` |
| `payment_day` | `VARCHAR(10)`, null | `ISSUE_DAY` or `MONTH_END`, for periodic payment only. |
| `compounding` | `VARCHAR(12)`, null | How often the contract compounds: `NONE`, `MONTHLY`, `QUARTERLY`, `SEMI_ANNUAL`, `ANNUAL`. |
| `day_count` | `VARCHAR(16)`, null | How the contract counts days (section 5). Null means not stated: the form and the register show the assumed method as an assumption, and it is never saved unless the person chooses it. |

**Held by the database:** exactly one of `security_id` and `account_id`; the
enum values, rate range and date order; `principal` and `closed_on` only with
`account_id`; one row per security; no row that is its own predecessor.

**Held by the service:**

- The security is of type `GIC`. Changing the type away from it deletes the
  row, as option terms are cleared, and undo brings it back. The security form
  and the AI and MCP confirmation say so before the change is saved.
- A security that becomes a GIC, by an edit, an undo or a redo, loses the prices
  a provider supplied, in the same transaction: its symbol is made up, so they
  may be another instrument's. Typed, imported and trade prices stay, without
  the adjusted close a provider left on them. One that stops being a GIC has its
  provider's prices fetched again after the commit. A currency changed in the
  same write also deletes the trade prices in the old one.
- The account is a Chequing, Savings, Cash, Asset or Other account, linked
  explicitly by the person. It is never an investment or debt account: a deposit
  inside an investment account is a security, so nothing can be listed twice.
- The security, account and predecessor belong to the same user, and a chain of
  predecessors never loops.

One account per deposit is the expected use, but there is no rule against a
second open term on an account, so an older ledger that pools deposits can still
be described. Because a balance then says nothing about any one deposit, closing
an account-held term is always explicit.

**Where interest goes is not derived from the terms.** Payment frequency and
compounding describe the contract and drive the calculation only. Interest paid
periodically may be credited to the deposit account or to another account; the
payout or renewal step asks, and matches interest already posted.

**Principal has two meanings, and the register shows both:**

| Figure | Security-held | Account-held |
|---|---|---|
| Original | What was paid for the units since the position was last at zero. Null if units were removed between purchases. | The stored `principal` |
| Remaining | Cost basis of the units still held; zero once redeemed | The stored `principal` while open; zero once closed |

So a redeemed deposit keeps its original amount in the history. A partial
withdrawal from an account-held deposit is not modelled in the first version.

**Status is worked out, never stored.** `closed_on` is a fact it reads:

| Status | When |
|---|---|
| `CLOSED` | Security-held: no units are held. Account-held: `closed_on` is set, or the account itself is closed. |
| `MATURED` | Not closed, on or after the maturity date |
| `ACTIVE` | Not closed, before the maturity date |
| `UNKNOWN` | Not closed, with no maturity date |

A zero balance or a successor alone never closes an account-held term. Missing
data never reads as closed.

A security held in two accounts is one contract with two positions. Principal,
status and figures are per position.

**Rollout.** Expand-only: a new table with its policy and its own
`ENABLE ROW LEVEL SECURITY` in the same migration (the "direct" bucket).
`previous_id` points into its own table, so a restore sets it after the rows are
in. PR A writes `security_id` rows only; `account_id`, `principal` and `closed_on`
are in the table from the start. If PR F wants to link the closing transaction,
it adds that column itself.

### 4.1 The boundary between the two workstreams

- `TermDepositsService` is the only writer of `term_deposits`, for both sources.
  PR A ships it for securities; PR F adds the account source to it.
- Terms are sent as one optional `termDeposit` object on the security create and
  update requests, so a security and its terms save together or not at all.
  Omitted means unchanged and null means remove.
- The register is one read, `GET /term-deposits`, with one row per position:

| Field | Meaning |
|---|---|
| `positionKey` | Stable key for the row: term id and account id |
| `id`, `previousId`, `nextIds` | The term and its links |
| `source` | `SECURITY` or `ACCOUNT` |
| `securityId`, `securityName`, `accountId`, `accountName`, `institutionId`, `institutionName` | Where it is held, with names to show. `accountId` and `accountName` are always set. |
| `contractNumber`, `currencyCode` | |
| `originalPrincipal`, `remainingPrincipal`, each with a reason | Null with a reason, never a guess |
| `annualRate`, `issueDate`, `maturityDate`, `paymentFrequency`, `paymentDay`, `compounding`, `dayCount`, `closedOn` | As stored; null is unknown |
| `status` | From the table above |

- The register shows contract facts only. It adds up nothing across currencies
  and feeds no balance, value or net-worth figure.
- Rows sort by maturity date, unknown dates last.
- A delegate sees a position only when they may read its account
  (INV-DELEGATION-002). A link to a term they may not see is left out, with
  nothing to say that it exists.

## 5. Interest rules

`P` is the principal, `r` the annual rate as a fraction. Days are counted from
the start date up to, but not including, the end date.

| Case | Rule |
|---|---|
| Simple | `P x r x days / Y`, with `days` and `Y` from the day count below |
| Compounding | Each whole compounding period multiplies the balance by `1 + r / F`. A part period adds `balance x r / F x days elapsed / days in period`, in actual days, or in 30-day months under `THIRTY_360`. The day count changes nothing else here. |
| Compounding, paid at maturity | "Accrued" counts from the issue date, on the compounded balance. Interest a bank has already credited is part of it, not extra to it. |
| Paid periodically | "Accrued" restarts on each scheduled payment. Periods end on the issue day of the month (clamped) or on month end; the first and last may be short. |
| Interest starts | On the issue date, or on the purchase date if that is later. |
| On or after maturity | Interest stops, unless the deposit is renewed as a new term. The figure is the maturity figure, marked matured. |

**Day count** is a term of the contract, not a setting of the country:

| `day_count` | Days | `Y` |
|---|---|---|
| `ACTUAL_365_366` | Actual | 365, or 366 when the interest year contains February 29. An interest year runs from one issue-date anniversary to the next, so a whole year always pays exactly `P x r`. |
| `ACTUAL_365` | Actual | 365 |
| `ACTUAL_360` | Actual | 360 |
| `THIRTY_360` | Every month counts 30 days; day 31 counts as 30 | 360 |

When it is not stated, figures use `ACTUAL_365_366` and the page names it. The
person can choose another in the form. Monize never picks one from a country or
currency.

Rounding: exact until the result, then `roundMoney` in the security's
or account's currency. The total for the term is rounded once and the last payment takes
the remaining cents, so the payments always add up to the total.

### 5.1 Worked examples (these become the tests)

| # | GIC | Expected |
|---|---|---|
| A | 10,000.00, 3.50%, 2025-09-24 to 2026-09-24, monthly at month end | 365 days, 350.00 total. First payment (7 days) 6.71; 31 days 29.73; 30 days 28.77; 28 days 26.85; last payment 22.02, not 22.05, so the total is 350.00 |
| B | 10,000.00, 4.00%, 5 years, compounded annually, paid at maturity | 12,166.53 at maturity |
| C | As B, compounded semi-annually | 12,189.94 at maturity |
| D | B, 100 days into the third year (a 365-day year) | balance 10,816.00, part period 118.53, value 10,934.53 |
| E | 10,000.00, 3.00%, 90 days, simple, paid at maturity, no February 29 in its interest year | 73.97 |
| F | As A, 2027-06-24 to 2028-06-24, which contains February 29 | 366 days, 350.00 total. First payment (7 days) 6.69; 31 days 29.64; last payment 22.03 |
| G | As F, day count `ACTUAL_365`, paid at maturity | 350.96 |
| H | 10,000.00, 3.50%, 365 days, `ACTUAL_360`, simple, paid at maturity | 354.86 |
| I | 10,000.00, 3.00%, 2026-01-31 to 2026-04-30, `THIRTY_360`, simple, paid at maturity | 90 days, 75.00 (89 actual days over 365 would give 73.15) |
| J | 10,000.00, 2.80%, from 2026-04-17, compounded annually, `ACTUAL_365_366` | After each year: 10,280.00 (365/365), 10,567.84 (366/366), 10,863.74 (365/365). From a published bank example. |

Banks move a posting that falls on a weekend, so a single monthly payment can
be a day or two of interest away from the schedule while the term's total
agrees. Payment figures are therefore labelled **estimated**.

**Leap years.** Published Canadian terms use a 365/366-day basis: the
[EQ Bank GIC agreement](https://eqbank.ca/legal/gic-agreement),
[Tangerine's account terms](https://www.tangerine.ca/en/legal/account-terms) and
[RBC's GIC rate page](https://www.rbcroyalbank.com/investments/gic-rates.html).
None of them says whether the 366 applies to the calendar year or to the GIC's
own year. This design uses the GIC's own year, which keeps a one-year GIC at
exactly its annual rate. [Scotiabank](https://www.scotiabank.com/content/dam/scotiabank/canada/en/documents/Scotiabank_Non-Registered_TFSA_RESP_and_RDSP_Guaranteed_Investment_Certificates_terms.pdf)
says interest is also paid for the leap day, so its total may be slightly
higher; `ACTUAL_365` gives that result. For example F the readings give 350.00 (this design), 350.50 (split by
calendar year) and 350.96 (366 days over 365), so the choice is worth less than
1.00 per 10,000.00 a year at 3.50%. The figures are labelled estimated, and the person
confirms the bank's amount at maturity.

A French bank does publish this choice: [Placement-direct's example](https://www.placement-direct.fr/actualites/tout-savoir-sur-le-compte-a-terme)
(example J) divides by 366 for the deposit year that contains February 29 and by
365 for the next, which starts in 2028. The
[French Treasury's deposits for local authorities](https://www.collectivites-locales.gouv.fr/gerer-les-finances-publiques-locales/execution-des-recettes-et-des-depenses-locales/recettes-locales/emprunts-et-tresorerie/comptes-terme)
use actual days over 360, with the opening day counted and the maturity day not:
`ACTUAL_360`. One country and one currency, two conventions, which is why the
day count belongs to the deposit.

### 5.2 Missing data

| Situation | Answer |
|---|---|
| No terms | No figures; the card offers to add them. |
| Rate, issue date, maturity date, payment frequency, payment day or compounding missing where needed | No interest figures. The missing fields are named. The register and reminders still work from the maturity date. |
| Day count not stated | Not missing: `ACTUAL_365_366` is used and named on the page. |
| Compounding together with periodic payment | Stored as the contract states it, but no figures in the first version, with the reason. |
| Account-held principal blank | Principal and interest are null, with the reason. |
| No units held | Zero principal, zero accrued. Known, not missing. |
| Cost basis unknown | Null, with the account and the reason. |
| Units removed part way through the term | Interest on what is still held; the card says so. |
| Short position | Null, with the reason. |

Figures are per position, in the security's or account's currency. Nothing is
converted, so no exchange rate is needed.

## 6. What the person sees

- **Register** (PR B2): every deposit by maturity date, with Active, Matured and
  All, and a filter by institution. A row opens its security or account.
- **Security form**: a "GIC / term deposit details" section when the type is GIC. Compounding
  appears only when interest is paid at maturity. Day count sits under "More
  details", since most people will not need it. Quote-provider fields hide.
- **Security page**: a card with principal, rate, term, days left, accrued
  interest and how much of it is already recorded, next payment (estimated),
  and value at maturity.
- **Reminders**: 30 and 7 days before maturity, then one "matured and not
  recorded" notice while the status is `MATURED`. A maturity date is all they
  need. They use the existing
  bond notification category, relabelled "Bonds and GICs", so no new switch
  and no migration. A changed maturity date earns a new set.
- **"Payout or renew"** on the card, and as the reminder's link.

### 6.1 Payout or renew, security-held

One dialog per account holding the GIC, prefilled and editable:

| Choice | What is written |
|---|---|
| Pay out | `REDEEM` of all units at principal, with the final interest |
| Renew principal | The same, then a new GIC and a `BUY` for the principal |
| Renew principal and interest | The same, with the `BUY` for principal plus all the interest the term paid |
| Renew another amount | The same, with the `BUY` for the amount typed |

"Final interest" on the redemption is only what is paid at maturity. A GIC that
pays monthly has already put earlier interest in the cash account, and a bank
may still roll the whole term's interest into the renewal: 10,000.00 that paid
350.00 over the year renews at 10,350.00. "Renew principal and interest" covers
this. It adds up the `INTEREST` rows recorded on the GIC in that account after
its issue date, plus the final interest, and shows the sum for the person to
check against the bank. The earlier rows are not written again; the `BUY` takes
that money from the cash account. If it is no longer there, the preview shows
the cash balance the renewal would leave.

Some people record interest every month on a GIC that pays only at maturity, so
that their totals show its current value. Those `INTEREST` rows are interest
already counted. The final interest is therefore prefilled as the term's total
less the `INTEREST` rows recorded on the GIC in that account: 10,000.00 at 3.50%
with 200.00 recorded prefills 150.00, not 350.00. If more was recorded than the
term earns, it prefills zero and says so.

Only rows dated after the issue date and up to maturity count. A row dated on
the issue date is the previous term's last interest when one security is reused
for a renewal.

The new GIC names the old one in `previous_id`. It copies the asset allocation, tags, currency, payment settings, day
count and description. The person enters the new rate, dates, name and symbol. The old
security becomes inactive only when no account still holds it.

Everything is written in one `withScopedDb` transaction: the redemption, its
interest, the new security and the purchase all commit or none do. It follows
`EmployeeOptionsService.exercise`. The preview and the commit call one resolver.
A second submit finds no units held and is refused under the holdings lock.

Undo is one step for the ledger rows. Whether it also removes the new security
and reactivates the old one is new work in the history service; task D1
settles it before the dialog is built.

### 6.2 Renewal, account-held

Built by Boileau in PR F, and specified there. It follows the same rules: the
new term names its predecessor, the old term stays in history, the person
confirms the bank's figure, `closed_on` is set on the old term, everything is
written at once, and a renewal in the
same account writes no transfer, because no money moved. Interest already
imported or typed in is never written again.

## 7. Invariants

| ID | Statement | Held by |
|---|---|---|
| INV-GIC-001 | A term belongs to exactly one GIC security or one deposit account of the same user, and an unknown term is null | table CHECKs and foreign keys; `TermDepositsService` |
| INV-GIC-002 | Accrued and projected interest are in no value, gain or net-worth total | the figures have their own endpoint; a guard test |
| INV-GIC-003 | No quote provider prices a GIC, and a security that becomes one loses its fetched prices | `isPricedByQuoteProvider` and its guard; `clearPricesAfterEdit` |
| INV-GIC-004 | A payout or renewal is written whole or not at all | one transaction |
| INV-GIC-005 | Each reminder is raised once per position and maturity date | dedupe key and its unique index |
| INV-GIC-006 | A deposit appears once in the register, and the register feeds no total | the source CHECK and account-type rule; a guard test |
| INV-GIC-007 | A renewal link is set explicitly and never loops | service check under lock |
| INV-GIC-008 | An account-held term closes only by `closed_on` or its account closing, never by a balance or a successor | one status function and its tests |

Also touched: INV-BALANCE-001, INV-HOLDING-001, INV-CACHE-001,
INV-DELEGATION-001, INV-DELEGATION-002.

## 8. Recomputation and concurrency

- Nothing computed is stored: no accrued interest, status, principal of a
  security or maturity value. Every read works them out from the terms and the
  ledger as they are, so a corrected transaction or term needs no rebuild and no
  version number.
- Terms save in the same transaction as their security, under the lock the
  security's update already takes. Two edits at once end as one of them, whole.
- A renewal takes the holdings lock first. The second of two submits finds no
  units and is refused.
- A reminder is claimed by its dedupe key. Two servers raise it once.

## 9. Test matrix

| Area | Cases |
|---|---|
| Table | Each CHECK refuses its bad row; RLS hides another user's rows; backup round trip with links; a backup from before the table |
| Write rules | Maturity date alone; every single field alone; reversed dates; terms on another type; type changed both ways; fetched prices gone and others kept; undo and redo |
| Interest | Examples A to J to the cent; payments sum to the total for every frequency and day count; issue on the 31st; February 29; the issue day, the day before maturity, maturity, after |
| Unknowns | Each row of section 5.2 |
| Isolation | Net worth, portfolio summary and holdings unchanged by adding, editing or removing terms |
| Reminders | 31, 30, 8, 7, 1 and 0 days before, 1 day after; a missed day; a second run; a changed date |
| Renewal | Each row of section 6.1; two accounts holding one security; a failure at each step leaves nothing written; double submit; undo |
| Sharing | A delegate with one of two accounts |
