---
title: "An account picker's filter stays a filter, and never falls back to every account"
author: Ken
date: 2026-12-30
branch: feat/account-picker-filters
id: l-2e0e60d2
scope: repo
status: active
src: agent
touches:
  - backend/src/saved-filters/saved-filter.contract.spec.ts
  - backend/src/saved-filters/saved-filter.types.ts
  - backend/test/integration/saved-filters.integration.spec.ts
  - database/migrations/20261230155705_saved_account_filters.sql
  - database/schema.sql
  - docs/backend/modules-and-runtime.md
  - docs/frontend/screens-and-dialogs.md
  - docs/frontend/ui-conventions.md
  - docs/future-plans/filter-panel-tasks.md
  - docs/future-plans/filter-panel.md
---

## Decided
- Account criteria sit in the account picker behind one word, "Filter", and unfold to a line of chips. Ken picked this from six mockups because the picker at rest stays as it was.
- Saved account filters are one app-wide list, not one per screen, because the same group of accounts is wanted on every report and widget.
- Reports and widgets keep the criteria or the saved filter itself, so an account opened later joins. Unticking one account turns it into a fixed list, because "all but this one" cannot be said in criteria.
- A filter that matches nothing is sent as an id no account has, because an empty list means every account to the server.
- Deleting a saved filter leaves its last criteria in place wherever it was used; if none of its accounts exist the place says "No accounts", because showing every account there would put wrong figures under an unchanged title.
- Monte Carlo, the momentum strategy, rules and saved report definitions only tick what matches now, because the server stores and runs a plain list for them.

In the code: `frontend/src/lib/account-choice.ts`, `frontend/src/lib/no-account.ts`, `frontend/src/hooks/useAccountPick.ts`, `frontend/src/components/accounts/picker/AccountPickerList.tsx`, `frontend/src/store/accountFiltersStore.ts`, surface `accounts` in `backend/src/saved-filters/saved-filter.types.ts`.

## Tried and ruled out
- Criteria always visible in the picker, or a second dialog: both made the common case, ticking two accounts, slower.
- Account holder as a criterion in the picker: the picker's account rows do not carry it.

## Watch out
- Investment accounts are pairs. `useAccountPick` takes a mode (`transactions`, `portfolio`, `ledgers`) that says which half is asked for; the wrong mode gives a selection the server answers with nothing.
- The Investments page must pass its selectable accounts to `usePersistedAccountFilter`, or a remembered cash half survives as a selection nobody can see.
