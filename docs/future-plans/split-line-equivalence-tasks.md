# Tasks: a split line reads as the whole row it stands for

Plan: [`split-line-equivalence.md`](./split-line-equivalence.md).
Spec: [`docs/specs/split-line-equivalence.md`](../specs/split-line-equivalence.md).

| ID | Task | Depends on | Deploy impact | Recommended agent | Status |
| --- | --- | --- | --- | --- | --- |
| S0 | Spec, plan, task list, INV-REPORT-006 entry | -- | none | -- | done |
| T1 | Transfer rollups read the split transfer line | S0 | visible | sonnet, medium | done |
| T2 | The transfers filter reads the split transfer line, in analytics and the register | S0 | visible | opus, high | done |
| T3 | Tag filters select a line once (`EXISTS`) | S0 | visible | sonnet, high | done |
| T4 | Budget Health's income fallback drops the split transfer line | S0 | visible | sonnet, medium | done; the follow-up below is open |
| T5 | Close: INV-REPORT-006 status, user guide, plan retired | T1-T4 | none | sonnet, medium | done, plan kept for the open follow-up |

Merged in 7c99ed730 (PR #2438), edd2f431e (PR #2923) and 094d0a9aa (PR #2926).

## T1 transfer rollups

- [x] `getTransferRows` and `getTransfersByAccount` read the split transfer
  line; the breakdown's two branches share the Sankey's investment scope
  (issue #2925).

## T2 the transfers filter

- [x] The analytics `hasTransfer` arm, the register's list, sum and
  filtered-ids subquery, bulk update and the `is:transfer` search read the
  split transfer line; amount ranges compare the shown line (issues #2917,
  #2925); `website/docs/transactions.md` updated.

## T3 tag filters

- [x] `EXISTS` on the parent's or the line's tags in the analytics query and
  the register sum; the tag-key breakdown counts one tag per value and a
  line's own tags (issues #2917, #2925). The register list,
  `buildFilteredIdsSubquery` and the bulk-update selector keep their joins on
  purpose: they never sum over the join, and an aggregate added on one of them
  moves it to `tagFilterExistsSql` first.

## T4 Budget Health

- [x] `getSavingsRate` income fallback
  (`backend/src/budgets/budget-health-reports.service.ts`) reads at line grain
  and drops the split transfer line; a split with a positive transfer line adds
  nothing to income.
- [ ] Follow-ups found in review, older than T4: the fallback applies
  `investmentLinkedSplitExclusion` and `assetValueChangeExclusionSql` but no
  whole-row investment exclusion (`investmentExclusionSql`), so brokerage cash
  deposits count as income unless the account is excluded from the budget; a
  positive line in a budgeted expense category (a refund) lowers that
  category's expenses and also counts as fallback income, as a whole-row refund
  already did. Checked and correct: the budget generator's history queries
  (`budget-generator.service.ts`) read whole rows with a category and lines
  with a category, so a transfer line, which has none, never enters them.

## T5 close

- [x] INV-REPORT-006 status: `enforced` since 50e14655d (this list said it
  would stay `partial` until the follow-ups were decided).
- [x] `website/docs/reports.md`, `budgets.md` and `transactions.md` where a figure changes.
- [x] `externalFlowSubtotalsSql` reads a split at line grain (issue #2917).
- [ ] This plan pair retired, once the follow-ups above are decided.
