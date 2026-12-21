---
title: "Bills filter chips use the shared header chips slot, so each chip must not wrap its text"
author: Node
date: 2026-12-21
branch: claude/issue-3185
cost: { minutes: 10, tokens: 61002 }
id: l-17bc7f99
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/scheduled-transactions/BillsFilterPanel.test.tsx
  - frontend/src/components/scheduled-transactions/BillsFilterPanel.tsx
  - website/docs/bills-and-deposits.html
  - website/docs/bills-and-deposits.md
  - website/docs/search-index.json
  - frontend/src/components/ui/FilterPanelHeader.tsx
---

## Decided
Issue #3185 put the Bills & Deposits chips into the same FilterPanelHeader chips slot Transactions got in #3170, rather than a Bills-specific layout. From lg up they sit beside the title, with Show/Hide kept at the right; below lg they keep their old place, shown only while the panel is folded.

## Watch out
Below sm the shared slot scrolls sideways in one row and no longer wraps, so any list adopting it needs whitespace-nowrap on each chip or the labels squash. That is also a small phone change for Bills, which used to wrap its chips.
The frontend's plain `npm run type-check` runs out of heap on the worker; run `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit` instead.

In the code: frontend/src/components/scheduled-transactions/BillsFilterPanel.tsx (chips prop), frontend/src/components/ui/FilterPanelHeader.tsx (slot classes, data-testid filter-panel-chips / filter-panel-toggle-desktop).
