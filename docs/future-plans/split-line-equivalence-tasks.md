# Tasks: a split line reads as the whole row it stands for

Plan: [`split-line-equivalence.md`](./split-line-equivalence.md).
Spec: [`docs/specs/split-line-equivalence.md`](../specs/split-line-equivalence.md).

| ID | Task | Depends on | Deploy impact | Recommended agent | Status |
| --- | --- | --- | --- | --- | --- |
| S0 | Spec, plan, task list, INV-REPORT-006 entry | -- | none | -- | done |
| T1 | Transfer rollups read the split transfer line | S0 | visible | sonnet, medium | done |
| T2 | The transfers filter reads the split transfer line, in analytics and the register | S0 | visible | opus, high | done |
| T3 | Tag filters select a line once (`EXISTS`) | S0 | visible | sonnet, high | done |
| T4 | Budget Health's income fallback drops the split transfer line | S0 | visible | sonnet, medium | done |
| T5 | Close: INV-REPORT-006 status, user guide, plan retired | T1-T4 | none | sonnet, medium | done, plan kept for the open follow-ups |

## T1 transfer rollups

- [x] `getTransferRows` (`backend/src/built-in-reports/monthly-category-breakdown.service.ts`):
  add the split transfer lines as a second branch, the way
  `splitTransferLegsQuery` (`cash-flow-sankey.service.ts`) does, with the
  line's rate basis (`ownTransferLegs(userId, "$1", "ts")`).
- [x] `getTransfersByAccount` (`backend/src/transactions/transaction-analytics.service.ts`):
  the same, by the line's parent account.
- [x] Restate "reads the outgoing leg at 90 EUR" to 180; add the whole-vs-split
  parity case.
- [x] Follow-up (done in issue #2925: both branches share the Sankey's
  investment scope, `INVESTMENT_EXCLUSION_NO_SPLITS` on the whole-row branch):
  the breakdown's whole-row transfer branch had no investment
  exclusion while its line branch must carry it (`investment-filter.guard.spec.ts`),
  so a transfer line on an investment-linked parent or in a brokerage sleeve is
  dropped while its counterpart counts. Import writes whole transfer rows in
  brokerage accounts; whether a split with a transfer line can live there is
  unverified. `getTransfersByAccount`, which the guard does not scan, gives its
  line branch the whole-row branch's scope, so its inbound and outbound net.
  The fix is one investment scope for both branches of the breakdown (the
  Sankey's, INV-SANKEY-003), which moves existing whole-row figures and needs
  its own agreement.

## T2 the transfers filter

- [x] Analytics `hasTransfer` arm: `transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL`.
- [x] Register: the same arm in `findAll`, `computeSplitAwareSum` and
  `buildFilteredIdsSubquery`, so only the transfer line hydrates.
- [x] Restate the "+90" monthly-totals case to 0; add the register case.
- [x] `website/docs/transactions.md`: the Transfers filter lists a split by its transfer line.
- [x] Bulk update (`transaction-bulk-update.service.ts`, `applyCategoryFilters`)
  selects a split by its transfer line under the Transfers filter, as the
  register lists it, and a recategorization through that view or an
  `is:transfer` search rewrites none of the split's category lines
  (`resolveCategoryRestriction`, `docs/specs/split-bulk-update.md` truth
  table A; issue #2917).
- [x] Issue #2925: a recategorization through the uncategorized pseudo-id
  rewrites only the uncategorized lines (with any real category's, in the
  range), a tag filter or a search only the lines it drew, and an amount
  range beside any search compares the matched line in the listing, its sum,
  the filtered totals, the export and the select-all
  (`registerRangeReadsLines`, `resolveLineRestriction`).
- [x] Follow-ups found in review (issue #2917): the `is:transfer` search term
  matches a split's transfer line at split grain; `amountFrom` / `amountTo`
  compare the shown line's amount under a category, transfer, tag or
  income/expense filter (`registerRangeReadsLines`), so the listing, its
  balance, the export rows and the select-all agree; the register export's
  CSV writes the hydrated lines' total, as the screen does.

## T3 tag filters

- [x] `createFilteredAnalyticsQuery` and `computeSplitAwareSum`: replace the two
  tag joins with `EXISTS` on the parent's tags or the line's tags.
- [x] The spec's tag example as an integration case on both reads.
- [x] `getTransactionBreakdownByTagKey` counted a row twice when two of its
  tags gave one value (`scope:home`, `Scope: home`); one tag per value joins
  now (issue #2917).
- [x] Follow-up (issue #2925): the tag-key breakdown attributed a row by its
  parent's tags only; a posting now carries its row's tags and a line's own,
  once per distinct value.
- [x] Left on joins on purpose: the register list (`findAll`),
  `buildFilteredIdsSubquery` and the bulk-update selector pick or hydrate rows
  and never sum over the join, so a repeated row changes no figure; an
  aggregate added on one of them moves it to `tagFilterExistsSql` first.

## T4 Budget Health

- [x] `getSavingsRate` income fallback (`backend/src/budgets/budget-health-reports.service.ts`):
  read at line grain and drop the split transfer line.
- [x] A split with a positive transfer line adds nothing to income.
- [ ] Follow-ups found in review, older than T4: the fallback applies no
  investment exclusion (`investmentExclusionSql`), so brokerage cash deposits
  count as income unless the account is excluded from the budget; a positive
  line in a budgeted expense category (a refund) lowers that category's
  expenses and also counts as fallback income, as a whole-row refund already
  did. Checked and correct: the budget generator's history queries
  (`budget-generator.service.ts`) read whole rows with a category and lines
  with a category, so a transfer line, which has none, never enters them.

## T5 close

- [x] INV-REPORT-006 status and known gap (stays `partial`: the follow-ups above).
- [x] `website/docs/reports.md`, `budgets.md` and `transactions.md` where a figure changes.
- [x] `externalFlowSubtotalsSql` reads a split at line grain: a transfer line
  into the boundary is internal, as a whole transfer row is, and the split's
  other lines count once (issue #2917).
- [ ] This plan pair retired, once the follow-ups above are decided.
