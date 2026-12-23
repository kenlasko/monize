---
title: "Card payments under the Sankey's Savings & investments: the figure is right, the list it opens is not"
author: Node
date: 2026-12-23
branch: claude/issue-3251
cost: { minutes: 3, tokens: 149408 }
id: l-f987d6e8
scope: repo
status: active
src: agent
touches:
  - backend/test/integration/cash-flow-sankey.integration.spec.ts
  - frontend/src/components/reports/CashFlowSankeyDiagram.tsx
---

## Decided
- Nothing about the fix yet: the owner was asked on issue #3251 where the doubled amount was seen and which fix to take.
- The class figure was run against real PostgreSQL with a chequing-to-card transfer: with the card in scope neither leg is read, with it out of scope the chequing leg counts once as "Other accounts". An incoming leg can never reach a destination class.
- The list behind the node is the likely cause: every transfer node opens all transfers of the report's accounts, both legs, and misses a split's transfer line.

## Tried and ruled out
- Looking for the doubling in the diagram's drawing code: it only merges categories, never the transfer classes.
- Explaining the doubled amount by the Transactions chart: it sums signed amounts, so the two legs net to zero.

## Watch out
- The unit test for the links asserts the broad transfer filter, so it passes with the defect in place and has to change with the fix.

In the code: `sankeyNodeHref` (frontend/src/components/reports/CashFlowSankeyDiagram.tsx) sends `categoryId=transfer`; the rules to match are `wholeTransferLegsQuery`, `splitTransferLegsQuery` and `classifyCounterpart` (backend/src/built-in-reports/); `reportSide` and `budgetFloat` are the precedents for an exact register filter.
