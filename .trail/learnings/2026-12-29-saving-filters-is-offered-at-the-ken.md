---
title: "Saving filters is offered at the foot of the filter panel as well as beside Filters, because a bookmark icon alone was taken for a missing feature"
author: Ken
date: 2026-12-29
branch: feat/saved-filters-visible
cost: { minutes: 41, tokens: 231236 }
id: l-fc48ae94
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/filters/FilterPanelSave.tsx
  - frontend/src/components/filters/SaveCurrentFilters.tsx
  - frontend/src/components/filters/useSavedFilters.ts
  - frontend/src/components/filters/SavedFiltersMenu.tsx
  - frontend/src/components/filters/FilterBar.tsx
  - frontend/src/components/filters/FilterPanel.tsx
  - website/docs/images/transactions-saved-filters.png
  - website/docs/images/transaction-filters.png
---

## Decided
Ken (2026-12-28) asked for saved filters, and on first use reported them missing: the only way in was an unlabelled bookmark icon joined to the Filters button. Ken then agreed two changes.
- The panel has "Save these filters" at its foot, where a person is when they finish choosing. It is there only while the filters on are not already one of the saved ones, and it opens the name box in place, in the phone sheet too.
- The button beside Filters reads "Saved" next to its icon. A phone keeps the icon alone, since the panel there says it in words.

In the code: `frontend/src/components/filters/FilterPanelSave.tsx`, `frontend/src/components/filters/SaveCurrentFilters.tsx` (the one form both places use), `frontend/src/components/filters/useSavedFilters.ts` (called once by each surface and given to both the bar and the panel).

## Tried and ruled out
- Opening the bar's own menu from the panel: on a phone it would stand over the sheet, with two focus traps, to show a list the person did not ask for.
- Letting each place remember for itself which saved filter is being edited: the panel would then not offer to replace the one put on from the menu.

## Watch out
- The panel now asks the server for the saved list as soon as it is open with a filter on, so a test that opens it needs `savedFiltersApi` mocked and the click or render awaited in `act`.
- An end-to-end test that ticks the only expense category sees "All expense categories" and an unticked box. Create a second category.
- `npm run test:changed` runs nearly the whole suite once `en/*.json` changes. Run the touched folders and the guards instead.
