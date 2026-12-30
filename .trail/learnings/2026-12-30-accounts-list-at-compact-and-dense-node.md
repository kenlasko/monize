---
title: "Accounts list: at Compact and Dense the balance itself opens the Investments and Cash breakdown"
author: Node
date: 2026-12-30
branch: claude/issue-3431
cost: { minutes: 7, tokens: 108737 }
id: l-570d2625
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/accounts/AccountRow.test.tsx
  - frontend/src/components/accounts/AccountRow.tsx
  - website/docs/accounts.html
  - website/docs/accounts.md
  - website/docs/search-index.json
---

## Decided
Compact and Dense show an investment account's two components in the standard help popover, with the balance figure as its trigger (issue #3431). It opens on hover, focus and tap, because the UI rules say hover help must also open on touch, although the discussion was content to leave phones out. The cost: a click or tap on that figure opens the breakdown instead of the account; the rest of the row still navigates.

## Tried and ruled out
A `title` attribute was not used: the UI conventions rule it out for information a reader needs.

## Watch out
The popover's text becomes the trigger's accessible name and replaces the figure drawn inside it, so the total is repeated in an sr-only span. Tests that look up the total by text find two matches at these densities. The figure's line is a flex container to keep the trigger from affecting row height (measured 36px Compact, 28px Dense, same as before).

In the code: frontend/src/components/accounts/AccountRow.tsx (combinedParts, InfoTooltip with multiline and usePortal).
