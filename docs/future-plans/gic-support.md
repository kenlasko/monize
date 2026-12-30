# GIC and term deposit support

Shared design for [issue 3394](https://github.com/kenlasko/monize/issues/3394)
and steps 2 and 3 of
[discussion 3223](https://github.com/kenlasko/monize/discussions/3223): real
terms on a GIC or term deposit, the interest it has accrued and what it pays at
maturity, a reminder, one step to record the payout or renewal, and a register
of every deposit by maturity date. The task list is
[`gic-support-tasks.md`](./gic-support-tasks.md).

Status: **approved**. The maintainer approved the new table on 2026-12-30, provided
it is generic enough for other countries' versions of a GIC (section 9.1). Issue
3394 is approved to build and assigned to both, and the maintainer left the
design choices to them.

| Owner | Builds |
|---|---|
| Dan | The shared table and its write rules, the interest calculator, reminders, payout and renewal of deposits held as securities |
| Boileau | The register (list endpoint and page), deposits held as their own account, including their renewals |

A deposit reaches Monize in one of two ways, and both use the same table:

- **Security-held**: a position in an investment account.
- **Account-held**: a bank account that is the deposit.

Grouping deposits for display or planning is a different thing. It is not an
account or an asset, it creates no balance or transaction, and this design adds
no table for it. The register filters by institution, account, currency and
status instead.

## 1. What is true today

- `GIC` is already a security type (`backend/src/securities/security-enums.ts`),
  but it is only a label. Rate, term and maturity live in the security's name.
- A GIC is normally entered as a purchase of quantity 1 at the deposit amount,
  so its price is the principal and its value is flat. Interest is typed in as
  `INTEREST` rows.
- At maturity a person records a sale or redemption, any final interest and a
  new purchase, often on the same security with its name edited. The old rows
  then sit under the new rate and maturity date.
- A redemption can already carry interest: `REDEEM` with `accruedInterest`
  (`docs/specs/redemption-accrued-interest.md`) writes one cash row for both.

## 2. What exists, and what this composes

| Need | Existing piece | Use |
|---|---|---|
| A small user-owned table beside a security | `security_splits` (`database/migrations/20261227005427_security_splits.sql`) | The pattern for the table, its RLS policy, backup, demo reset and undo. |
| Type-specific fields in the form | `backend/src/securities/security-option-terms.ts`, `frontend/src/components/securities/OptionDetailsFields.tsx` | The pattern for the write rules and the form section. |
| Exact decimals and dates | `ExactDecimal` (`backend/src/bonds/domain/exact-decimal.ts`), `backend/src/bonds/domain/calendar-date.ts` | The calculator's arithmetic. |
| Principal still on deposit | `replayPositionBasis` (`backend/src/securities/position-basis-replay.ts`) | Cost basis per account. |
| "Today" for a person | `financialTodayOf` (`backend/src/bonds/bond-valuation.service.ts`) | As-of date for the figures and the reminder. |
| No quote lookup | `isPricedByQuoteProvider` (`backend/src/securities/provider-priced.util.ts`) | Gains the GIC type. |
| Notifications | `BondNotificationService` (`backend/src/bonds/bond-notification.service.ts`), `NotificationDispatchService.notify` | Pattern: daily producer, dedupe key per event, delivery outside the transaction. |
| Several rows, one entry | `EmployeeOptionsService.exercise` (`backend/src/securities/employee-options.service.ts`): `outerWrite`, `createdAt`, `linkedGroupLegs` | Pattern for the renewal's transaction and its single undo. |

### 2.1 Why not the bond engine

The engine (`docs/backend/bond-adapters.md`) looks like a natural home, but it
does not fit:

1. Its terms are a shared catalog filled only from an official source or by an
   administrator (INV-BOND-006). A GIC is a private contract whose numbers the
   holder types.
2. Its `ACTUAL_DAYS_IN_PERIOD` accrual makes every whole month exactly 1/12 of
   a year. A 10,000.00 GIC at 3.50% would show 29.17 every month. One year of
   real monthly statements from a Canadian bank fits actual days over 365
   instead: 29.73 for 31 days, 28.77 for 30, 26.85 for 28.

A GIC gets a small calculator of its own that reuses the engine's decimal and
calendar helpers and writes nothing to the bond tables.

## 3. Product decisions

1. **One row per term, linked to the one before it.** A renewal is a new term
   with its own rate and dates, and names its predecessor. The link is always
   set by the person or by the renewal step, never guessed from a date or name.
   Security-held: the new term is a new security. Account-held: it may stay in
   the same account or move to another.
2. **Principal comes from the ledger where the ledger knows it.**
   Security-held: the cost basis of the units still held, never typed.
   Account-held: the balance may include credited interest, so the contractual
   principal is a field of its own, and blank means unknown.
3. **Accrued interest is shown, not added to value (first version).** Market
   value, gain and net worth stay as they are. This matches how marketable
   bonds show accrued interest and avoids counting interest twice when it is
   paid to cash. The cost: a compounding GIC looks flat until it matures.
4. **Every term is optional, and unknown stays unknown.** A maturity date alone
   is enough for the register and the reminders. Interest figures appear only
   when everything they need is known; otherwise the missing field is named.
5. **No quote provider prices a GIC.** A made-up symbol can match a real ticker.
6. **Asset class is prefilled only on a new GIC**: Cash for a term of one year
   or less, Fixed Income beyond that, and nothing when a date is missing. It is shown in the form and editable, and
   stored as an ordinary `assetWeightings` entry. Existing GICs are untouched.
7. **Nothing posts by itself.** Monize calculates and reminds; the person
   confirms every payout with the bank's figure.

Out of scope: market-linked, step-rate and variable-rate GICs, early
redemption penalties, choosing a day count from the country, detecting deposits on
import, a portfolio or grouping feature, converting old pooled ledgers, automatic interest posting, and a tax view of accrued interest.

## 4 to 7. Rules

The data, interest rules, screens and invariants are in
[`docs/specs/term-deposits.md`](../specs/term-deposits.md), under the same
section numbers. That file is the only place they are written.

## 8. Delivery

| PR | Contents | Owner | Needs | Changes money? |
|---|---|---|---|---|
| A | The shared table, write rules, form section, terms on the security page, no price lookup | Dan | -- | No |
| B1 | Accrued interest and value at maturity on the security page | Dan | A | No, display only |
| B2 | The register: `GET /term-deposits` and its page | Boileau | A | No, read only |
| C | Reminders | Dan | A | No |
| D | Payout or renew, security-held | Dan | B1 | **Yes** |
| F | Account-held deposits: terms on an account, then renewal | Boileau | A | **Renewal: yes** |

After A merges, Dan and Boileau can work at the same time: B1, C and D stay in
the security page, the calculator and the notifications; B2 and F stay in the
register and the account form. A change to the table or to section 4.1 is agreed
in issue 3394 first. PR C covers security-held deposits; F adds account-held
ones to the same producer.

AI and MCP access is a later step: `backend/src/mcp/tools-list-budget.spec.ts`
caps the tool list at its present size, and raising it is the maintainer's call.

## 9. Decisions and open points

Settled in issue 3394 and discussion 3223:

| Decision | Settled by |
|---|---|
| Approved to build, split between Dan and Boileau; design left to them | Maintainer, issue 3394 |
| One shared model for security-held and account-held deposits | Both |
| Renewals are linked terms, set explicitly | Boileau's request, adopted |
| Interest may be added to the deposit or paid to cash | Boileau's request, adopted |
| No import detection and no country-specific interest rules at first | Both |

Settled in Boileau's review of the first draft:

| # | Point | Outcome |
|---|---|---|
| R1 | Principal | Stored for account-held only. The register shows original and remaining separately. |
| R2 | Where interest goes | Never derived from compounding. No payment account is stored in PR A. |
| R3 | Status | Worked out, with an explicit closing date for account-held terms |
| R4 | Account types for account-held deposits | Savings, Cash, Asset, Other, and Chequing. The link is always explicit. |
| R5 | Renewal links | One predecessor, several successors. Joining two deposits is a stated limit. |
| R6 | Several deposits in one account | Not the expected use, but not refused. Each term has its own closing date. No grouping feature. |
| R7 | Calculator | Separate from the bond engine |
| R8 | Accrued interest | Beside the value, outside net worth, labelled an estimate. The bank's statement is the authority. |
| R9 | Reminders | 30 and 7 days, in the bond category relabelled "Bonds and GICs" |
| 4.1 | Register fields | Added `paymentDay`, names, `positionKey` and the two principals |

Settled by the maintainer's approval:

| Point | Outcome |
|---|---|
| One table, one explicit `closed_on` date per account-held term, no rule or setting for grouped accounts | Approved |
| The link to the closing transaction is left to PR F | Proposed to Boileau, no objection so far |
| Grouping is a display matter, outside this series | Approved. If wanted, it is a general Monize feature. |

### 9.1 Generic across countries

| Concern | How the table handles it |
|---|---|
| Name | The table, service and API say "term deposit". "GIC" appears only as the existing security type and in text a language can word its own way. |
| Day count | A field of the contract with four common conventions, never derived from a country |
| Currency | The security's or account's own; nothing is converted |
| High rates | Up to 1000% |
| How it is held | As a security or as an account |
| Step, variable or market-linked rates | The deposit can be listed and get reminders with the rate blank. No interest figures. |
| Tax, guarantees, early-withdrawal penalties | Not stored. A country that needs them adds its own fields later. |
