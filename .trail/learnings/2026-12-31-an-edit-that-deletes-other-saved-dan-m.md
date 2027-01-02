---
title: "An edit that deletes other saved data says so where it is approved, not in the MCP tool description"
author: Dan M
date: 2026-12-31
branch: fix/gic-review-findings
id: l-3ba91546
scope: repo
status: active
src: agent
touches:
  - backend/src/securities/securities.service.ts
  - backend/src/mcp/tools/investments.tool.ts
  - backend/src/ai/actions/ai-action-builder.service.ts
  - frontend/src/components/securities/SecurityForm.tsx
---

## Decided
- A change to one field can delete a dependent record. Example: a GIC with a rate of 3.25% is changed to an ETF, and its rate and dates go with the type. The form, the assistant's card and the MCP confirmation each say this before the save, because undo helps only someone who noticed.
- The server's preview works out the warning, and only when there is something to lose. A GIC with no terms gives none.
- The MCP tool descriptions stay as they are, because their total size is capped and the person approving never reads them.

## Watch out
- MCP confirms in three ways: one item, a batch, and a batch confirmed one by one. The assistant has a single and a bulk card. Each writes its own text and needs its own test.

In the code: `deletesTermDeposit` on the security update preview.
