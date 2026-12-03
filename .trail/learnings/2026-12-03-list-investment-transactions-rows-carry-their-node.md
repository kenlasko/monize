---
title: "list_investment_transactions rows carry their id (#2732)"
author: Node
date: 2026-12-03
branch: claude/issue-2732
cost: { minutes: 5, tokens: 78949 }
touches:
  - backend/src/mcp/tools/investments.tool.spec.ts
  - backend/src/securities/investment-transactions.service.spec.ts
  - backend/src/securities/investment-transactions.service.ts
  - docs/backend/ai-and-payees.md
---

## Decided
- `LlmInvestmentTxRow` carries `id` from `getLlmInvestmentTransactions`; it is what `manage_investment_transactions` update/delete take back as `transactionId`, on both the assistant and MCP (shared method).
- No output-schema or description change: `listInvestmentTransactionsOutput.transactions` is an open-object array, so `tools/list` does not grow.

## Tried and ruled out
- `list_transactions` as a source of investment ids: it excludes brokerage accounts (`brokerageExclusionForEntity`).

## Watch out
- MCP tool specs: `scopes` is comma-separated ("read,write"), and `list_investment_transactions` needs `accountsService.resolveAccountFilter` mocked or the handler returns an error with no structuredContent.
- Backend `npm run typecheck` runs out of heap at the default limit on this machine; `NODE_OPTIONS=--max-old-space-size=4096` works.
- `trail check` flags many keyword-overlap false positives on `docs/backend/ai-and-payees.md:117` (charges/fees/taxes learnings) for any edit to that line.
