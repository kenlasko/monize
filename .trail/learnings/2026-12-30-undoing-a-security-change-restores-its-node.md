---
title: Undoing a security change restores its asset class and country split; list values are bound by column type
author: Node
date: 2026-12-30
branch: claude/issue-3436
cost: { minutes: 15, tokens: 126532 }
id: l-06c329c7
scope: repo
status: active
src: agent
touches:
  - backend/src/action-history/undo-jsonb-columns.ts
  - backend/src/action-history/action-history.service.ts
---

## Decided
- Undo and redo of a security restore the asset-class and country splits, not only the sector split (issue #3436).
- The raw re-insert turns an array into JSON only for columns named as JSONB, in a list a test checks against the schema. Before, undoing the delete of a security that had a sector split failed outright, because the driver sends an array in a form JSONB refuses.

## Tried and ruled out
- Turning every array into JSON on re-insert: it breaks undoing a payee delete, because payee abbreviations are a text array, not JSONB.

## Watch out
- Other security fields (description, websites, favourite flag, price alert, price chart, quote source settings) are still not restored by undo. Left out on purpose and reported: some are changed by paths that record no history, so restoring them could overwrite a newer value.

In the code: backend/src/action-history/undo-jsonb-columns.ts, ALLOWED_COLUMNS in backend/src/action-history/action-history.service.ts
