---
title: "Transactions filter chips sit on the header row on desktop, rendered once and moved with CSS"
author: Node
date: 2026-12-20
branch: claude/issue-3170
cost: { minutes: 8, tokens: 69557 }
id: l-ac79ddd4
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/TransactionFilterPanel.test.tsx
  - frontend/src/components/transactions/TransactionFilterPanel.tsx
  - frontend/src/components/ui/FilterPanelHeader.tsx
  - website/docs/transactions.md
  - website/docs/images/transaction-filters.png
---

## Decided
Issue #3170: from lg up the active-filter chips sit on the Filters header row beside the title and stay visible when the panel is expanded; below lg they keep their old place (own line under the header, collapsed only). The Show/Hide toggle moves next to the title on desktop when chips are present, because the title and toggle are one button and chips cannot be nested in it.

## Tried and ruled out
Rendering the chips twice (a desktop copy in the header plus the mobile copy below): jsdom ignores CSS, so every remove button would exist twice and the many getByLabelText/getByRole chip tests would break; it also doubles the accessibility tree.

## Watch out
On mobile the chips wrapper keeps -mx-4 for edge-to-edge scrolling; inside the flex-wrap header that only fills the width because it is basis-full plus grow. Removing grow makes the row 2rem too narrow.

In the code: FilterPanelHeader `chips` slot (order-last basis-full grow, lg:order-none lg:basis-0; `hidden lg:flex` when expanded, data-testid filter-panel-chips). Only TransactionFilterPanel passes it.
