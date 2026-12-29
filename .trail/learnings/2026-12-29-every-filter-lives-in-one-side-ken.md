---
title: "Every filter lives in one side panel with chips and typed filters, on Transactions, Bills & Deposits and Investments, and a person can save a set of them to th…"
author: Ken
date: 2026-12-29
branch: feat/filter-side-panel
cost: { minutes: 1, tokens: 5055 }
id: l-a11dfee0
scope: repo
status: active
replaces: l-b5900cca
src: agent
touches:
  - frontend/src/components/filters/SavedFiltersMenu.tsx
  - frontend/src/components/filters/FilterBar.tsx
  - frontend/src/lib/saved-filters.ts
  - frontend/src/components/investments/InvestmentRegisterHead.tsx
  - backend/src/saved-filters/saved-filter-ids.ts
  - docs/future-plans/filter-panel.md
---

## Decided
Ken (2026-12-28) picked candidate A of three clickable mockups, a docked panel on the right, with candidate B's type-a-filter search box, and then asked that saved filters, Bills & Deposits and Investments ship in the same first release.
- One chip per filter, not per value: the text opens that filter, the x removes it and keeps the rest, Clear all has an Undo. Amounts ignore the sign, with Either / Money out / Money in; charts and totals above a list answer the same filters as the list.
- From issue #3272: accounts can be chosen by institution, type and tax treatment. "Every match" is stored as the rule, so an account opened later joins by itself.
- Saved filters are kept with the account, one list for each page and for each Investments register. The server stores what a link would carry and does not interpret it. A named period is saved by its name, so Last Month follows the calendar.
- A saved filter never blocks deleting an account, payee, category or tag. The id stays in it and matches nothing, because dropping it would widen the list to more than was asked for. A payee merge moves the id to the payee that is kept.
- Closed to delegates and personal access tokens: a filter names accounts a delegate may not see.

In the code: `frontend/src/components/filters/` is the kit, `frontend/src/components/scheduled-transactions/BillsFilterControls.tsx` the smallest surface to copy, `backend/src/saved-filters/` the store. What is left is in `docs/future-plans/filter-panel-tasks.md`.

## Tried and ruled out
- Running the panel to the top of the window: at 1440 pixels it squeezed the app header until its icons were cut off. It hangs below the header.
- Keeping the brokerage columns on window widths: with the panel open the pinned actions covered price, fees and total. The table now measures itself; account, then fees, then price give way, the total last.
- Keeping a saved filter's name in the box after the last filter is removed: the next, unrelated set would then offer to replace it.
- Not built: Accounts and Reports on the kit, account holder, detailed tax treatment.

## Watch out
- Anything drawn beside the docked panel must measure its own container. A `lg:` rule counts the panel's 376 pixels as its own.
- A date filter that was taken off is an empty text, and the investment transactions route answers 400 to an empty date. The page then says that nothing matches, which hides the failure.
- An id in capitals or without hyphens passes a check on its value and is then missed by the id remap, which compares text. In a support backup that would leave a person's own id in the file, so ids are put in one spelling before anything rewrites them.
- A parameter that names records must end in Id or Ids, or no merge, restore or support backup finds it.
- `next dev` writes a `frontend/AGENTS.md` of its own; do not commit it. Chromium does not start on this host, so browser scripts run in the Playwright image.

In the code: `BROKERAGE_COLUMN_CLASS` in `frontend/src/components/investments/InvestmentRegisterHead.tsx`, `getTransactions` in `frontend/src/lib/investments.ts`, `savedFilterIdLists` in `backend/src/saved-filters/saved-filter-ids.ts`.
