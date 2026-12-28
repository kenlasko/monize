# Pivot table: reconcile a tag key against account balances

Specification for discussion #2090 (Savings Buckets), labelled
`approved-to-build`. Agreed scope for this first PR, as posted on the
discussion:

> On the pivot table, when the columns are a tag key, show the report's
> account balance and an "Unassigned" figure (account balance minus the
> bucket total), so the buckets can be reconciled against the accounts.
> Opening balances per bucket would be a separate, later PR.

Read `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`,
`docs/specs/custom-report-pivot.md` and `docs/system-invariants.md` before
starting. This spec is a starting point: where the code says otherwise,
follow the code and note the difference in the PR description.

## 1. The problem

A user divides the money in a set of accounts into "buckets" using a tag key
(`Bucket:Vacation`, `Bucket:Insurance`, ...). A custom report pivot with
rows **Month** and columns **Tag key `Bucket`**, filtered to those accounts,
shows how much moved into and out of each bucket. What it cannot show is
whether the buckets still add up to the money actually in the accounts. A
transaction someone forgot to tag makes the two drift apart silently.

## 2. What the user sees

A new option in the pivot layout editor, shown only when one axis is
**Tag key**:

- **Reconcile with account balances** (checkbox, off by default).

When on, a **Reconciliation** block appears under the pivot table:

| Line | Figure |
|---|---|
| One line per account in the report's Account filter | That account's balance as of the report's end date |
| **Accounts total** | Sum of the account lines |
| **Tagged total** | Every line in those accounts carrying a value of the tag key, from the beginning of the ledger to the report's end date |
| **Unassigned** | Accounts total minus Tagged total |

Unassigned of zero means every dollar in the accounts is in a bucket. A
nonzero figure is shown in the warning colour and is the money that is in no
bucket (or the sum of untagged movements since the buckets were set up).

### Worked example

Accounts WS Joint Spending 3,517.77, WS Joint Savings 49,491.51 and
Tangerine Savings 28,426.36. Bucket-tagged lines over all time total
81,435.64.

| | |
|---|---:|
| WS Joint Spending | 3,517.77 |
| WS Joint Savings | 49,491.51 |
| Tangerine Savings | 28,426.36 |
| **Accounts total** | **81,435.64** |
| **Tagged total** | **81,435.64** |
| **Unassigned** | **0.00** |

An untagged 50.00 interest deposit into Tangerine afterwards makes the
Tangerine line 28,476.36, Accounts total 81,485.64, Tagged total unchanged,
Unassigned 50.00.

## 3. Definitions (the decisions this PR makes)

1. **Which accounts.** The accounts named by the report's **Account**
   filter conditions. If the report names no account, or its filters are
   ones the accounts cannot be read from unambiguously (an Account
   condition mixed with other condition types in an OR group, or Account
   conditions in more than one AND group), the block is not computed and
   shows a one-line note saying why. Do not guess.
2. **As of when.** The report's resolved end date. A balance uses the one
   shared definition in `backend/src/common/ledger-balance.sql.ts`
   (INV-BALANCE-001), never a hand-written copy (`ledger-balance-sql.spec.ts`
   enforces this). An end date in the future therefore includes
   future-dated rows, as the tagged total does, so the two stay comparable.
   An account that was not there yet at the end date holds zero, by the same
   inception rule as the Account Balances report: its opening balance does
   not travel back to days before it.
3. **Tagged total is cumulative, not the report period.** It ignores the
   report's start date: a bucket's balance is everything ever tagged to it,
   so comparing a balance with one period's movement would be meaningless.
   It reads lines the same way the `TAG_KEY` axis does (a split line's own
   tags plus its transaction's, `tag-values-sql.ts` / `loadAllLineTags`),
   counting each line once however many values of the key it carries
   (INV-REPORT-008). It excludes VOID rows exactly as the ledger does.
4. **Report settings that do not apply.** Direction, category type and
   category group filters narrow the pivot, not the reconciliation: a
   balance counts every movement. The block says "All movements, all
   dates to <end date>" so the difference from the table above is explicit.
5. **Currency.** Figures in the report's currency. An account in another
   currency converts at the end date's rate through the existing converter,
   or at today's rate while the end date is still to come: no rate exists for
   a future day, and one more than 45 days old at the date asked for is
   refused. The missing-rate note names the day the rate was read for.
   A missing rate withholds the figure (`value: null` plus `knownValue`),
   never treats it as 1:1 (INV-FX-001, pivot invariant P3). Unassigned is
   withheld when either side is.
6. **Storage.** The checkbox is a field on `config.pivot` (JSONB), so no
   migration. A report saved before reads as off.

## 4. Where it goes

Backend (`backend/src/reports/`):

- `entities/custom-report.entity.ts`: `PivotConfig` gains
  `reconcileAccounts?: boolean`. Validate in `validatePivotLayout`: only
  with a `TAG_KEY` axis.
- New `report-pivot-reconcile.ts`: given the user, account ids, tag key and
  end date, returns per-account balances, the tagged total and Unassigned.
  All reads through `withScopedDb` in one transaction (CONTRIBUTING: one
  database door). Reuse `ledgerBalanceJoin` / `LEDGER_BALANCE_EXPRESSION`
  and `tagValuesArrayExpr`; no new SQL spellings of either.
- `reports.service.ts`: in the pivot branch, when the option is on, call it
  and attach the result.
- `dto/pivot-result.dto.ts`: `PivotResult` gains an optional
  `reconciliation` (accounts with id, name and figure; accountsTotal;
  taggedTotal; unassigned; `notComputedReason` when section 3.1 refuses),
  figures as `PivotFigure` so withholding works the same way.

Frontend (`frontend/src/components/reports/`):

- `PivotLayoutEditor.tsx`: the checkbox, shown only with a Tag key axis.
- `PivotTable.tsx` (or a small new component beside it): the block.
- Export: CSV and PDF include the block below the table.
- English catalogs only, then `npm run i18n:pseudo`; the full locale pass is
  the final commit after Ken accepts the change.

Docs:

- `docs/specs/custom-report-pivot.md`: a new section for this, with the
  worked example.
- `website/docs/reports.md`, Pivot Table section: a short paragraph and the
  example.

## 5. Tests

Backend unit (`report-pivot-reconcile.spec.ts`):

- The worked example: Unassigned 0.
- An untagged deposit: Unassigned equals it.
- A split transaction with lines tagged to two buckets and one untagged
  line: only the tagged lines count, each once.
- A net-zero split whose untagged line balances tagged lines (an "opening
  balances" entry): account balance unchanged, Tagged total rises by the
  tagged lines.
- A line carrying two values of the key counts once in Tagged total.
- Rows dated after the end date and VOID rows are excluded from both sides.
- The report's start date does not change Tagged total.
- A transfer between two included accounts tagged on both legs nets to zero
  in Tagged total and in Accounts total.
- A foreign-currency account with and without a rate: withheld, never 1:1.
- An end date still to come converts at today's rate.
- Each refusal in section 3.1 returns `notComputedReason` and no figures.

Backend integration: one real-PostgreSQL case for the worked example
(confirms the shared ledger and tag SQL agree).

Frontend: the checkbox appears only with a Tag key axis and round-trips
through save; the block renders figures, the warning state, the withheld
state and the not-computed note; export includes it.

Run each layer's checks from `AGENTS.md` and quote the results in the PR.

## 6. Out of scope (later PRs, if wanted)

- Opening balances per tag value (would need a new table and its own
  approval).
- Savings goals per bucket (Ken's `docs/future-plans/savings-goals.md`).
- An "All Time" choice for a saved custom report's timeframe.
- Hiding individual pivot columns.

## 7. PR checklist

- Branch from the latest `main`; one concern; link discussion #2090.
- Conventional commit prefix, e.g. `feat(reports): reconcile a pivot tag key against account balances`.
- Disclose AI assistance with a `Co-Authored-By:` trailer.
- Name INV-BALANCE-001, INV-FX-001 and INV-REPORT-008 in the PR description.
- Tick every box in the PR template.
