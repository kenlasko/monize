---
title: "Pebble register: tags beside the category, only where they fit (#2940)"
author: Node
date: 2026-12-08
branch: claude/issue-2940
cost: { minutes: 10, tokens: 86090 }
touches:
  - docs/frontend/tables-and-registers.md
  - frontend/src/components/transactions/TransactionList.tsx
  - frontend/src/components/transactions/TransactionList.uiStyles.test.tsx
  - frontend/src/components/transactions/variants/PebbleRegister.tsx
  - frontend/src/components/transactions/variants/PebbleRowTags.tsx
  - website/docs/search-index.json
  - website/docs/transactions.html
  - website/docs/transactions.md
---

## Decided
- Tags render in `PebbleRowTags` (frontend/src/components/transactions/variants/), inside the Pebble row's category column, reusing the tier table's pill look and `list.row.filterByTag`; `onTagClick` is now passed from TransactionList to PebbleRegister.
- "When there's space" = a container query on the category column itself (`@container/pebble-category`, strip shown from `@3xs`), not a viewport breakpoint: from `lg` the inspector eats the width.
- Strip is `flex-1 basis-0 min-w-16 h-5 flex-wrap overflow-hidden`: category keeps its width first, and a tag that does not fit wraps onto the hidden line and drops out whole.
- Gated on `hidden.has('tags')` like Attachments.

## Tried and ruled out
- A list-wide container breakpoint: the category column's share varies with Balance/Status columns, so measuring the column is more direct.
- Refactoring TransactionRow's duplicated tag pill markup into a shared component: out of scope, left as is.

## Watch out
- jsdom has no layout; tests can only assert the container/visibility classes, not what actually fits.
- frontend/node_modules is empty at start; `npm ci` first. Website guide edits need `npm run docs:build` (regenerates search-index.json and the .html).
