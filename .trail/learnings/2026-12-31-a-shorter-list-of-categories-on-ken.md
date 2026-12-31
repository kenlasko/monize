---
title: A shorter list of categories on Bills and Deposits still has to store every subcategory of the one that is ticked
author: Ken
date: 2026-12-31
branch: fix/filter-panel-critique
cost: { minutes: 1, tokens: 2474 }
id: l-8239b34a
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/bills-filters.ts
  - frontend/src/components/scheduled-transactions/BillsFilterControls.tsx
---

## Decided
Ticking a parent category in the Bills & Deposits filter also stores the subcategories the list leaves out because no schedule uses them. Ken chose the short list (2026-12-31), but bills are matched by the exact category: without the left-out ones a saved "Food" filter would miss a bill added later under a subcategory nobody uses yet. They have no row, are not counted in the chip, and come off with their parent.

## Tried and ruled out
- Storing only what the list shows. A code review caught it, because nothing on screen looks wrong until a later bill is missing.
- Giving the left-out ones a row once the parent is ticked: rows that empty the list would appear under the reader's pointer.

## Watch out
- Any other list shortened to what the rows use has the same trap when its choice is saved. Check what is stored, not only what is offered.
- When the only listed subcategory is ticked, the shared list ticks its parent too, so the left-out ones come along.

In the code: `listedCategoryIds` and `withUnlistedCategories` in `frontend/src/lib/bills-filters.ts`; `ownCategories` in `BillsFilterControls.tsx`.
