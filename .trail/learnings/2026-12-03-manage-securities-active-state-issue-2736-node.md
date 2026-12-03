---
title: "manage_securities active state (issue #2736): list filter, isActive edits, budget-neutral"
author: Node
date: 2026-12-03
branch: claude/issue-2736
cost: { minutes: 30, tokens: 294739 }
touches:
  - backend/src/ai/query/tool-executor.service.spec.ts
  - backend/src/ai/query/tool-executor.service.ts
  - backend/src/mcp/tools/investments.tool.spec.ts
  - backend/src/mcp/tools/investments.tool.ts
  - backend/src/securities/securities.service.spec.ts
  - backend/src/securities/securities.service.ts
  - docs/backend/mcp.md
  - frontend/src/components/ai/BulkConfirmationCard.test.tsx
  - frontend/src/components/ai/BulkConfirmationCard.tsx
  - frontend/src/components/ai/TransactionConfirmationCard.test.tsx
---

## Decided
- list: accountName optional (absent = every security, capped at 200 with totalCount/truncated), status active|inactive|all (default all), every row carries isActive.
- update takes isActive. The deactivation refusal lives in SecuritiesService.update itself (after the row FOR UPDATE, value change against the locked row), so PATCH, AI card and MCP commit share it; an edit that omits isActive takes it from the locked row.
- isActive travels on descriptors/rows only when the caller named it, never the merged current value.
- The MCP manage_securities growth was paid for by trimming its own describes and prose: 4,076 bytes before and after, no budget change.

## Tried and ruled out
- Calling deactivate()/activate() after update() in the commit: two transactions, a refusal after a committed write.

## Watch out
- securities.service.spec's default lockedRowOf reads the same object update() mutates before the lock; a test about the locked row's is_active must set lockedRowOf to its own snapshot.
- Undo of a security update restores isActive from beforeData without the held-shares check (action-history undoSimpleEntity); not fixed here.
