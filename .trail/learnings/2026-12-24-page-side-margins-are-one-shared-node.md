---
title: "Page side margins are one shared value, cut to a quarter; pages with a maximum width stay centred"
author: Node
date: 2026-12-24
branch: claude/issue-3276
cost: { minutes: 42, tokens: 169928 }
id: l-64109b21
scope: repo
status: active
src: agent
touches:
  - docs/specs/dashboard-edit-mode.md
  - frontend/src/app/taxes/forms/page.tsx
  - frontend/src/app/taxes/payroll-deductions/page.tsx
  - frontend/src/app/taxes/retirement-accounts/page.tsx
  - "frontend/src/app/warranties/[id]/page.tsx"
  - frontend/src/components/accounts/shared/AccountDetailShell.tsx
  - frontend/src/components/budgets/BudgetBackLink.tsx
  - frontend/src/components/categories/detail/CategoryDetailHeader.tsx
  - frontend/src/components/currencies/detail/CurrencyDetailHeader.tsx
  - frontend/src/components/payees/detail/PayeeDetailHeader.tsx
---

## Decided
- Issue #3276 asked for the left and right margins of all pages to be cut by at least 75%. They are now 4px on a phone, 6px on a tablet and 12px on a desktop, from one shared value that the header and the pinned bar also read, so all three stay lined up.
- Pages with a maximum width (Settings, report editors) stay centred: removing the cap would stretch forms across the screen. The maintainer was told and can ask for it.
- The guide's screenshots were not retaken: nearly every one shows the old margin.

## Tried and ruled out
- A row for the margin in the frontend instruction index: it went over the file's byte ceiling, so the rule lives only in the screens and dialogs document.
- Building the backend and frontend e2e images together: the Docker daemon dropped out mid-build, probably from memory.
- A dev server on the host with Playwright in a host-network container: the container could not reach it.

## Watch out
- Anything that pulls left on a phone by 4px uses up the whole margin. Back links did, and their focus ring went off-screen; the pull now starts at the tablet width.
- Vitest answers a CSS import with an empty string, even with ?raw, so a test on a stylesheet must read it from disk.

In the code: `--page-gutter` in frontend/src/app/globals.css, used as `px-(--page-gutter)` and cancelled with `-mx-(--page-gutter)`; frontend/src/test/page-gutter.guard.test.ts. For a browser check, start only `postgres backend` from docker-compose.e2e.yml, then run `next dev -p 3001` and Playwright inside one Playwright container on the stack's network with INTERNAL_API_URL=http://backend:3000. `next dev` writes an untracked frontend/AGENTS.md; delete it.
