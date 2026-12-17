# Plan: a split line reads as the whole row it stands for

Executes [`docs/specs/split-line-equivalence.md`](../specs/split-line-equivalence.md)
(discussion #2403); read the spec first. The task list is
[`split-line-equivalence-tasks.md`](./split-line-equivalence-tasks.md).

Status: **built, one follow-up open.** S0 and T1 to T5 are merged (7c99ed730,
PR #2438; edd2f431e, PR #2923; 094d0a9aa, PR #2926), and INV-REPORT-006 is
`enforced` (50e14655d). What remains is the follow-up found in review of T4,
older than T4 itself, and retiring this plan pair once it is decided.

## What is left

Budget Health's income fallback (`getSavingsRate` in
`backend/src/budgets/budget-health-reports.service.ts`) reads at line grain and
drops the split transfer line, but it applies only
`investmentLinkedSplitExclusion` and `assetValueChangeExclusionSql`, not the
whole-row `investmentExclusionSql`:

- brokerage cash deposits count as income unless the account is excluded from
  the budget;
- a positive line in a budgeted expense category (a refund) both lowers that
  category's expenses and counts as fallback income, as a whole-row refund
  already did.

Either change moves an existing Budget Health figure, so it needs its own
agreement before it is built. The task list's T4 entry has the detail.

## What to run

- Backend: `npm run lint && npx tsc --noEmit && npm run typecheck`, the specs
  the change touches, `npm run test:changed`, and, because it changes a query,
  `npm run build && npm run test:integration -- budget-health-split-transfer`.
- Frontend: nothing unless the change alters a response type.
