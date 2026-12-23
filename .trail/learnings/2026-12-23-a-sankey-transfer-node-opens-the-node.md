---
title: A Sankey transfer node opens the register on exactly the transfers its figure counts
author: Node
date: 2026-12-23
branch: claude/issue-3251
cost: { minutes: 57, tokens: 374606 }
id: l-a6d3dbe5
scope: repo
status: active
replaces: l-f987d6e8
src: agent
touches:
  - backend/src/built-in-reports/sankey-flow-register.ts
  - backend/src/transactions/transaction-bulk-update.service.ts
  - backend/src/transactions/transactions.service.ts
  - backend/test/integration/cash-flow-sankey-register.integration.spec.ts
  - frontend/src/app/transactions/page.test.tsx
  - frontend/src/app/transactions/page.tsx
  - backend/src/transactions/transactions.controller.spec.ts
  - backend/src/transactions/transactions.controller.ts
  - docs/specs/sankey-cash-flow.md
  - frontend/src/components/reports/CashFlowSankeyReport.test.tsx
---

## Decided
- The owner saw the card payments in the transactions list after clicking the node, not in the chart: the figure was right, the list was wrong.
- The register got its own filter for a transfer node, reached only by clicking one (owner's choice: no entry in the Filters panel), and the account nodes of the Subcategories view use it too.
- The filter carries the report's accounts separately from the register's account filter, because they decide which transfers are internal. When the two lists are equal the link sends the list once, or a report over a hundred or so accounts would pass the request header limit.
- An acting delegate is refused: the filter reveals what kind of account is on the other side of a transfer.

## Tried and ruled out
- Narrowing with the existing Transfer category filter: it lists both legs, lists transfers inside the report, and misses a split's transfer line.

## Watch out
- Any command that moves the register to an account outside the report (the transfer pill, the account switcher) has to let go of the node, or the list is empty.
- The payee and category widgets still ignore this filter, as they already ignore the report-side and budget-float filters; a report-scoped bulk command still ignores the budget float.

In the code: `sankeyFlowPostingSql` (backend/src/built-in-reports/sankey-flow-register.ts), `sankeyFlowParams` (frontend/src/lib/sankey-flow-filter.ts); `cash-flow-sankey-register.integration.spec.ts` compares every node's figure with the register's rows.
