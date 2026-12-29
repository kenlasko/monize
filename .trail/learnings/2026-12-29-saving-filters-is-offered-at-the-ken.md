---
title: "Saving filters is offered at the foot of the filter panel as well as beside Filters, because a bookmark icon alone was taken for a missing feature"
author: Ken
date: 2026-12-29
branch: feat/saved-filters-visible
cost: { minutes: 79, tokens: 502448 }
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
  - frontend/src/i18n/messages/de/common.json
  - frontend/src/i18n/messages/es/common.json
---

## Decided
Ken (2026-12-28) asked for saved filters, and on first use reported them missing: the only way in was an unlabelled bookmark icon joined to the Filters button. Ken then agreed two changes.
- The panel has "Save these filters" at its foot, where a person is when they finish choosing. It is there only while the filters on are not already one of the saved ones, and it opens the name box in place, in the phone sheet too.
- The button beside Filters reads "Saved" next to its icon. A phone keeps the icon alone, since the panel there says it in words.

In the code: `frontend/src/components/filters/FilterPanelSave.tsx`, `frontend/src/components/filters/SaveCurrentFilters.tsx` (the one form both places use), `frontend/src/components/filters/useSavedFilters.ts` (called once by each surface and given to both the bar and the panel).
- Ken missed the favourite account buttons as soon as the filter panel replaced them (2026-12-28) and asked for them back. They are a row above the search box on Transactions: one click shows that account alone, a second click every account, and the other filters stay. This reverses "quick favourite buttons above the chart are gone" from the filter panel work.
- The row exists beside the search box and the panel because those two add an account to the filter. Switching is a different command, and none of the filter controls does it in one click.
- Ken asked for each account's own icon at the left of its button and for the colour to follow the colour theme. The account in force is filled with the palette's accent.
- On a phone the row scrolls sideways and brings the account in force into view. On a wider screen it wraps, because a mouse cannot scroll a row without a visible bar.

In the code: `frontend/src/components/transactions/filters/FavouriteAccountsRow.tsx`; `bg-blue-600 text-white` in both modes.
- A failure in the transaction form's test file is not by itself evidence against a branch. Measured 2026-12-29 on an idle machine: 2 of 6 runs failed on main and 2 of 6 on the branch, with one to three failures a run (one other run on the branch had eight). Two tests recur: the new payee contact lookup that waits for the confirm dialogue, and the shared expense section for a saved row. The cause was not looked for.
- After retaking guide pictures, keep only the ones that show what the branch changed and put the committed versions of the others back: the rest differ only in dates and demo figures.

## Tried and ruled out
- Opening the bar's own menu from the panel: on a phone it would stand over the sheet, with two focus traps, to show a list the person did not ask for.
- Letting each place remember for itself which saved filter is being edited: the panel would then not offer to replace the one put on from the menu.
- The row in place of the page's subtitle, which was 32 pixels shorter: Ken was shown both and chose the row on a line of its own. It has the full width there; under the title it shares the line with Quick Add and New Transaction.
- The lighter accent step that the main buttons use in dark mode: white text on it is under 4.5:1 in 11 of the 18 palettes. The darker step is under it only in Nord.
- The shared Button component for the buttons: Pebble draws its primary button in black and MS Money draws every button grey, so the account in force would not have worn the accent.
- Blaming machine load for the payee test: it failed on an idle machine too, and running only its group always passed, which hid the problem.

## Watch out
- The panel now asks the server for the saved list as soon as it is open with a filter on, so a test that opens it needs `savedFiltersApi` mocked and the click or render awaited in `act`.
- An end-to-end test that ticks the only expense category sees "All expense categories" and an unticked box. Create a second category.
- `npm run test:changed` runs nearly the whole suite once `en/*.json` changes. Run the touched folders and the guards instead.
- Two full-page mockups that differ by one row read as the same picture. Ken could not see the difference until they were cropped to the part that changed and put one above the other.
- Beside the open filter panel the account card is 256 pixels wide, and its four icons left the account's name no room at all. The name now keeps a width of its own and the icons wrap under it.
- A capture copy of the app that stays up past midnight collects notifications, so every picture gains a red "9+" on the bell. Mark them read before capturing.
- A guide picture taken in a window narrower than the desktop one gets the tablet layout with the bottom bar. Make the window shorter, not narrower.

In the code: `frontend/src/components/transactions/TransactionForm.test.tsx`, `e2e/docs-screenshots/transactions.spec.ts` (`transactions-favourites`), `update notifications set is_read = true where not is_read` in the capture database only.
