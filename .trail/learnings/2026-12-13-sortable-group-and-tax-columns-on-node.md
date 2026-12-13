---
title: Sortable Group and Tax columns on Categories list
author: Node
date: 2026-12-13
branch: claude/issue-3019
cost: { minutes: 4, tokens: 61052 }
touches:
  - frontend/src/components/categories/CategoryList.groups.test.tsx
  - frontend/src/components/categories/CategoryList.mobileWrapped.test.tsx
  - frontend/src/components/categories/CategoryList.tsx
---

## Decided
SortField in CategoryList.tsx gained 'group' and 'tax'; sort keys are effectiveCategoryGroupName and treatment+padded percentage, empty values always last in both directions.

## Tried and ruled out
Hiding the phone slim-header buttons for hidden columns: the persisted sort field could then strand a phone on an order it cannot undo, so all SORT_FIELDS stay.

## Watch out
CategoryList.mobileWrapped.test.tsx pins the slim header's button list; adding a SortField changes it. Fresh worktree needs npm ci --ignore-scripts before vitest.
