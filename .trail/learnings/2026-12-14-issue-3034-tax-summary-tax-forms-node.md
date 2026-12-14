---
title: "Issue #3034: tax summary <-> tax forms links, phone cards for forms and lines"
author: Node
date: 2026-12-14
branch: claude/issue-3034
cost: { minutes: 7, tokens: 103986 }
touches:
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/de/taxes.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/es/taxes.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/fr/taxes.json
  - frontend/src/i18n/messages/hi/reports.json
  - frontend/src/i18n/messages/hi/taxes.json
  - frontend/src/i18n/messages/id/reports.json
  - frontend/src/i18n/messages/id/taxes.json
---

## Decided
- The Tax forms & lines "tables" are `ul` rows in `TaxFormsManager`, not tables. On phones each `li` is a bordered card (`max-sm:` classes) with the name above its buttons. From `sm` up it is the old divided list.
- The forms page links to `/reports/tax-summary` from the toolbar row beside "Suggest tax categories". The report toolbar gets an always-visible link to `/taxes/forms`, kept before `ReportToolbarActions`, which must stay the last child.
- New keys: `taxes.forms.taxSummaryLink` and `reports.taxSummary.manageFormsLink`, translated in all 20 locales (en-GB has no taxes.json).

## Tried and ruled out
- Running prettier on the two components reformatted the whole files. The repo does not run prettier on frontend files (lint-staged runs eslint only), so I reverted it.

## Watch out
- The worktree has no `frontend/node_modules`. Run `npm ci --ignore-scripts` first, then `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit`, because plain tsc runs out of heap.
- A page change also needs `npm run docs:build` for `website/docs/*.html` and `search-index.json`.
- The second `backToTaxes` key in `taxes.json` is the `forms` one; the first is in `landing`.
