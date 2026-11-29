---
title: "MCP's card-by-card commit builds each DTO by hand, which is how a transfer's category was dropped"
author: Ken
date: 2026-11-29
branch: fix/mcp-transfer-card-category
cost: { minutes: 1, tokens: 3505 }
id: l-c34c5560
scope: repo
status: active
src: agent
touches:
  - backend/src/mcp/tools/transactions.tool.ts
  - backend/src/ai/actions/ai-actions.service.ts
---

## Decided
- Fixed the dropped transfer category in place rather than routing MCP commits through the assistant's shared commit path, because that refactor touches every MCP write and is a separate change; it is the structural fix for this bug class, since the hand-built DTOs are what drifted.
- When a commit starts writing a field, the confirmation the user approves names it too, because otherwise the user approves a category they never saw; transfer prompts show it through one shared note helper.

## Watch out
- The card-by-card path skips the class-validator DTO pass the relay/REST confirm path applies, so the same card can be accepted on one path and refused on the other.
- A field-by-field audit against the assistant's execute methods is the check to repeat when either side gains a field, because nothing ties the two DTO builders together.

In the code:
- backend/src/mcp/tools/transactions.tool.ts: commitCard, confirmLineFor, categoryConfirmNote
- backend/src/ai/actions/ai-actions.service.ts: execute* methods, commitApproved, toValidatedDto
