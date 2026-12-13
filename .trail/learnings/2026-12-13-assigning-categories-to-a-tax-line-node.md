---
title: Assigning categories to a tax line from the Tax Lines form
author: Node
date: 2026-12-13
branch: claude/issue-3017
cost: { minutes: 25, tokens: 178836 }
touches:
  - frontend/src/i18n/messages/de/taxes.json
  - frontend/src/i18n/messages/es/taxes.json
  - frontend/src/i18n/messages/fr/taxes.json
  - frontend/src/i18n/messages/hi/taxes.json
  - frontend/src/i18n/messages/id/taxes.json
  - frontend/src/i18n/messages/it/taxes.json
  - frontend/src/i18n/messages/ja/taxes.json
  - frontend/src/i18n/messages/ko/taxes.json
  - frontend/src/i18n/messages/nl/taxes.json
  - frontend/src/i18n/messages/pl/taxes.json
---

## Decided
- Issue #3017: the Tax Lines pane's add and edit rows carry a category MultiSelect (`useLineCategories`, `lib/tax-line-categories.ts`). Saving sends one `PATCH /categories/:id` with the whole `taxLines` list per changed category, so server validation, the 20-link cap and per-category undo apply unchanged. No backend endpoint was added.
- Adding appends `{form, line, copy: null}` and sets `taxInclude: true` (the Tax Summary skips a category left out of tax reports). Removing drops every copy of the line and keeps all else (CT-4).
- Options are flat "Parent: Child" (`getCategorySelectOptions`): the hierarchical MultiSelect cascades a parent tick to its subtree.

## Tried and ruled out
- Surfacing a raw `Error.message` for a failed category update: it hides which/how many; the catalog string carries count plus `{reason}`.

## Watch out
- The write is not atomic across categories and replaces each category's list from the page's last read; a concurrent category edit elsewhere can be overwritten.
- Docs screenshots: follow website/README.md "Running them" (DEMO_MODE false, DISABLE_HTTPS_HEADERS, docs:admin, then seed.js). Build the e2e backend and frontend images one at a time; a parallel build killed buildkit here. `website/docs/images` must be writable by the Playwright container (chmod 777, then restore).
