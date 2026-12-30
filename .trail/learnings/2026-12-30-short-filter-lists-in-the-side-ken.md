---
title: "Short filter lists in the side panel are pills, and a tag or currency pill carries its icon or symbol"
author: Ken
date: 2026-12-30
branch: feat/filter-pills
id: l-648376c0
scope: repo
status: active
src: agent
touches:
  - docs/frontend/screens-and-dialogs.md
  - frontend/src/components/filters/FilterChoices.tsx
  - frontend/src/components/tags/tagOptionIcon.tsx
  - frontend/src/components/transactions/filters/TransactionFilterControls.test.tsx
  - frontend/src/components/transactions/filters/TransactionFilterControls.tsx
  - frontend/src/components/ui/MultiSelectList.tsx
  - frontend/src/components/ui/OptionPills.tsx
  - frontend/src/components/ui/choice-button.ts
  - frontend/src/hooks/useTransactionFilters.ts
  - website/docs/search-index.json
---

## Decided
Ken (2026-12-30) asked for Status, Tags and Currency in the filter panel to be pills instead of tick boxes, with the tag's icon and the currency's symbol inside.
- The pills are a way of drawing the existing list, not a second list, so its search, Select all and Clear stay.
- The tag's icon takes the tag's own colour; the pill itself takes the theme's accent when on, so on and off never depend on the colour a person gave a tag.
- A currency whose symbol is its own code (CHF) shows the code once.

In the code: `optionStyle="pills"` on `frontend/src/components/ui/MultiSelectList.tsx`, `frontend/src/components/ui/OptionPills.tsx`, `tagOptionIcon`, `currencySymbolFor`.

## Watch out
- A pill keeps one font weight in both states. Bold only when pressed makes it wider and moves the pills after it.
- A pill is a button with `aria-pressed`, so a test finds it by the role button, no longer checkbox.
- Accounts, Category and Payee keep rows: they are nested, grouped or long.
- Running the docs build beside the guard tests fails the website docs guard, because it reads the pages while they are being rewritten.
