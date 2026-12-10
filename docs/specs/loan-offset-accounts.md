# Loan offset accounts

Status: implemented (INV-LOAN-012). Australian home-loan use case.

## 1. What it is

An offset account is a transaction or savings account linked to a loan or
mortgage. Its balance reduces the balance the loan's interest is charged on.
The repayment does not change: what is no longer paid in interest goes to
principal, so the loan is paid off sooner. This is how Australian lenders run
offset accounts, and it is the only behaviour implemented; a lower repayment
over the same term is not offered.

## 2. The link

- `accounts.offset_loan_account_id` on the offset account, nullable, FK to
  `accounts(id)` `ON DELETE SET NULL`, never the account itself. A loan can have
  several offset accounts; an account offsets at most one loan.
- Allowed only from a `CHEQUING` or `SAVINGS` account (`OFFSET_ACCOUNT_TYPES`),
  to an open `LOAN` or `MORTGAGE` (`OFFSETTABLE_LOAN_TYPES`) owned by the same
  user, in the same currency. `assertOffsetLoanAccount` refuses anything else
  inside the create or update transaction, before the write. An edit that moves
  the account to another type unlinks it.
- Deleting the loan unlinks its offset accounts; deleting an offset account just
  removes it from the sum.

## 3. The offset balance

`offset(d) = SUM over linked accounts of max(0, balance(d))`, where `balance(d)`
is the one as-of ledger expression (`LEDGER_BALANCE_EXPRESSION`). An overdrawn
account offsets nothing rather than adding interest. Only accounts whose type
and currency still qualify are counted. A loan with no offset account offsets 0:
that is a fact of the ledger, not a missing figure.

## 4. Pricing (truth table)

`interest = roundMoney(max(0, debt(d) - offset(d)) * periodicRate)`.
Payment, principal bound, fees and "paid off" read `debt(d)` unchanged.

| debt | offset | rate / period | payment | interest | principal |
|---:|---:|---:|---:|---:|---:|
| 200,000 | 0 | 0.5% | 1,500 | 1,000 | 500 |
| 200,000 | 50,000 | 0.5% | 1,500 | 750 | 750 |
| 200,000 | 250,000 | 0.5% | 1,500 | 0 | 1,500 |
| 200,000 | -500 (overdrawn) | 0.5% | 1,500 | 1,000 | 500 |

Every purpose of `priceInstallment` (template, posting, reconfigure,
settlement, sync) uses the offset at the installment's own date, as do
`nonAnnuityInstallment` (LINEAR, INTEREST_ONLY: principal unchanged), the
first installment written by payment setup and the rate-update response.

## 5. Projection

The loan-anchor endpoint returns `offsetBalance`, dated at the next due date
(or today without a schedule). The client projection (`generateLoanSchedule`,
budget and method schedules) charges each period's interest on
`interestBearingBalance(balance, offsetBalance)` and holds the offset constant
to the payoff; the Offset accounts panel says so. Interest saved and repayments
saved are the projection without the offset minus the projection with it,
shown only when both reach payoff.

## 6. Known gaps

- Rate inference from booked interest divides by the whole debt, so it reads a
  lower rate for a loan with an offset.
- No PostgreSQL integration test of `OFFSET_BALANCES_AS_OF_DATES_SQL` yet.
