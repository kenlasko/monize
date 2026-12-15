---
title: "Tax tool pages switch through a caret beside the title, built from the one list of tax tools"
author: Node
date: 2026-12-15
branch: claude/issue-3054
cost: { minutes: 1, tokens: 1337 }
id: l-d6d723df
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/taxes/tax-tools.ts
  - frontend/src/components/taxes/TaxToolSwitcher.tsx
  - frontend/src/app/taxes/page.tsx
  - frontend/src/app/taxes/payroll-deductions/page.tsx
  - frontend/src/app/taxes/forms/page.tsx
  - frontend/src/app/taxes/retirement-accounts/page.tsx
  - frontend/src/i18n/messages/en/taxes.json
---

## Decided
Issue #3054: each tax tool page carries the same EntitySwitcher caret as the report pages, with the current tool listed and highlighted (showCurrent), matching Reports as the issue asked. The caret is passed to PageHeader both as titleAdornment and as collapsedSwitcher so the mobile collapsed header shows it too.
The list of tax tools lives once, shared by the Taxes landing cards and the switcher, so a new tool is one entry and appears in both. Tour anchors stay on the landing page only.

## Watch out
Regional variants (en-GB, en-US) are lean overrides and need no new keys. `npm run type-check` can run out of heap on a small machine; `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit` completes.

In the code: frontend/src/components/taxes/tax-tools.ts (TAX_TOOLS), frontend/src/components/taxes/TaxToolSwitcher.tsx (useTaxToolSwitcher), strings under taxes.landing.switcher.
