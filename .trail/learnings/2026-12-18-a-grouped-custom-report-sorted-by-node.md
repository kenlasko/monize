---
title: A grouped custom report sorted by its own grouping column orders by the row label
author: Node
date: 2026-12-18
branch: claude/issue-3125
cost: { minutes: 10, tokens: 117217 }
id: l-57f41b3f
scope: repo
status: active
src: agent
touches:
  - backend/src/reports/reports.service.spec.ts
  - backend/src/reports/reports.service.ts
  - backend/test/integration/investment-category-postings.integration.spec.ts
---

## Decided
- Issue #3125: grouped rows (tag, category, payee) hold the group's name only in `label`; the per-transaction fields (`tags`, `category`, `payee`) are empty on them, so sortData tied every row and the amount order showed through. A sort by the column the report is grouped by now maps to LABEL.
- A test for a custom report's sort uses three groups whose amount order differs from both A-Z and Z-A (names Alpha, Mike, Zulu with amounts -10, -90, -50). With two groups, one alphabetical direction always matches one amount order, so the test can pass with the sort broken (a reviewer caught this on issue #3125).
- Check each new sort test by taking the fix out and watching it fail.
- On PR #3127 (issue 3125, a reports sort fix in ReportsService.execute only), CI shard 3/4 failed one case: "keeps a reinvestment's postings in the security's currency, on its own account" hit Jest's 30 s timeout. That case creates a cross-currency REINVEST, which fetches a live market rate when none is stored. It is the same flake seen on PR 3119 (issue 3119). The branch does not touch that path, so it was left for the CI re-run and not patched here.

## Watch out
- Only the three groupings whose column names the dimension are mapped. Sorting a grouped report by an unrelated transaction column (e.g. Memo on a by-month report) is still a no-op. Time groupings were left out because a period label is not guaranteed to sort as text.
- The issue also asked for click-to-sort on the summary table's headers. That is a separate feature and was not built.
In the code: GROUPED_LABEL_COLUMN in backend/src/reports/reports.service.ts, used where execute resolves report.config.sortBy.
- Pin the negative case too: a sort by a column the report isn't grouped by must keep the default order. Compare it with a run that has no sortBy, rather than hard-coding the order.
In the code: backend/src/reports/reports.service.spec.ts, the "sorting" describe (categoryRows helper and the issue #3125 cases).
- This flake has now hit two unrelated PRs. The lasting fix is to stub the rate provider (or seed the CAD/USD rate for 2026-03-15) in the investment category integration specs, as its own change.
In the code: backend/test/integration/investment-category-postings.integration.spec.ts:379, InvestmentTransactionsService.create.

## Tried and ruled out
- Swapping two groups' amounts to "fix" a two-group test: the report's default order is by signed value, so it's easy to guess wrong about which group comes first. Three groups remove the guessing.
