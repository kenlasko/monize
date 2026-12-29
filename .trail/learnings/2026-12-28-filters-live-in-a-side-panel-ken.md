---
title: "Filters live in a side panel with a chip per filter and a search box you can type them into, starting with Transactions"
author: Ken
date: 2026-12-28
branch: feat/filter-side-panel
cost: { minutes: 1, tokens: 3538 }
id: l-b5900cca
scope: repo
status: active
replaces: l-76caf840
src: agent
touches:
  - frontend/src/components/transactions/filters/TransactionFilterControls.tsx
  - frontend/src/lib/account-scope.ts
  - docs/future-plans/filter-panel.md
  - frontend/src/components/transactions/register-columns.ts
  - e2e/tests/transaction-filters.spec.ts
  - frontend/src/hooks/useTransactionFilters.ts
---

## Decided
Ken (2026-12-28) picked candidate A of three clickable mockups, a docked panel on the right, together with candidate B's type-a-filter search box. It was built as a shared kit and put on the Transactions page first, so other screens can take it up without spending page height on fields. This takes over from the earlier choice to leave the layout alone and only unclip the dates.
- One chip per filter, not per value: the text opens that filter, the x removes it and keeps the rest, Clear all has an Undo.
- Still in force from the critique answers: amounts ignore the sign, with Either / Money out / Money in; clicking a category keeps the other filters; charts and totals above the list answer the same filters as the list.
- From issue #3272: accounts can be chosen by institution, type and tax treatment. "Every match" is stored as the rule, so an account opened later joins by itself; "Ones I tick" is a fixed list.
- Quick favourite buttons above the chart are gone; favourites come first in the account list instead.

In the code: `frontend/src/components/filters/` is the kit, `frontend/src/components/transactions/filters/TransactionFilterControls.tsx` the surface to copy, `frontend/src/lib/account-scope.ts` the account rule. Remaining surfaces are in `docs/future-plans/filter-panel.md`.

## Tried and ruled out
- Running the panel to the top of the window, as the help panel does: at 1440 pixels it squeezed the app header until its icons were cut off. The panel hangs below the header instead.
- Leaving the register alone beside the panel: at 1440 pixels Amount slid under the pinned row actions. Normal density now gives back side padding below 1536 pixels of register, and long account and category names are cut short below 1180.
- Not built, because each needs Ken's go-ahead or stored data Monize lacks: saved views, account holder, detailed tax treatment, and counts beside each choice.

## Watch out
- Anything drawn beside the docked panel must measure the page, not the window. A `lg:` rule still counts the panel's 376 pixels as its own; use a container query.
- Links and saved filters may hold a signed range. It keeps its signed meaning and says so, until the reader edits it.
- Back and Forward only break in a real browser, so their regression test is an e2e spec. A synthetic event in a unit test never shows it.
- A user whose only expense category is ticked sees "All expense categories" on the chip. That is the older shortening rule, not a bug.
- `next dev` writes a `frontend/AGENTS.md` of its own. It is not part of the project; do not commit it.
- Chromium does not start on this host. Run the scripts in the Playwright image whose version matches the installed one in e2e, on the host network.

In the code: `REGISTER_NARROW_INSET` and `REGISTER_ACCOUNT_CELL_CAP` in `frontend/src/components/transactions/register-columns.ts`, `e2e/tests/transaction-filters.spec.ts`, `syncedQueryRef` in `frontend/src/hooks/useTransactionFilters.ts`.
