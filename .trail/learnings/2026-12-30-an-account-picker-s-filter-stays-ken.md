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
- A report, widget or page follows a saved account filter only when the reader
  pressed it or just saved it. Ticks that happen to name the same accounts stay a
  plain list, because two saved filters can match the same ticks, and a filter can
  name accounts the place does not offer; following it would then change later
  figures without anybody having asked.
- A filter that matches no account asks for an id nobody has, on every read, since
  an empty account list means all accounts everywhere in the app.
- Replacing a list filter keeps the accounts the place does not list, because the
  reader never saw them to take them out.
- A rule kept in the browser carries whose it is: unlike a list of ids, no pruning
  would stop the next person signing in there from inheriting it.
- The account section of the Bills & Deposits filter panel is given every account the reader has, closed ones included and an investment pair as one. Saved account filters are named, put on and replaced against that list, so a list holding only accounts with a schedule would name a filter wrongly and lose its other accounts when it is replaced.
- A schedule is matched on either half of an investment pair: a scheduled investment is stored on the brokerage half, a bill or transfer on the cash half.
- Typing in the search box still suggests only accounts some schedule is on, because any other suggestion would empty the list.
- A deleted institution stays in the filter as "Unknown" and can be unticked, as a payee that is gone does on this page. Dropping it would make a saved filter show everything.
- Ken pointed out that the caret menu beside the account's name on Transactions had been left out of the account picker work. It now lists the saved account filters and has the word "Filter" with the same criteria, in the panel, its folded bar and the phone header.
- Its rows keep switching in one click and have no tick boxes: the panel exists for one account only, so ticking a second would take the menu away under the reader. "Show these N accounts" puts every match on the page instead.
- The Bills & Deposits filters are kept with the id of the person they were set for, not cleared at sign-out: the page promises they stay on in this browser, and for another person they are none.

## Tried and ruled out
- Criteria always visible in the picker, or a second dialog: both made the common case, ticking two accounts, slower.
- Account holder as a criterion in the picker: the picker's account rows do not carry it.
- Following whichever saved filter the ticks match: it offered to replace a filter
  nobody had used, and picked one of two at random.
- Writing localStorage inside a setState updater: React does not run it for a
  component on its way off the screen, so a tick made just before leaving was lost.
- Reducing the accounts with `registerAccounts`, as Transactions does: it drops the brokerage half, and scheduled investments could not be filtered at all.
- Using the multi-account picker as it is there, as Investments does: Investments names any number of accounts in its title, while the Transactions panel goes as soon as there are two.

## Watch out
- Investment accounts are pairs. `useAccountPick` takes a mode (`transactions`, `portfolio`, `ledgers`) that says which half is asked for; the wrong mode gives a selection the server answers with nothing.
- The Investments page must pass its selectable accounts to `usePersistedAccountFilter`, or a remembered cash half survives as a selection nobody can see.
- The open list is a dialog named like its button, so tests look the picker up by
  the button role, not by label.
- A report that returns early with an empty state has to keep its toolbar, or the
  filter that emptied it cannot be taken off.

In the code: `followedFilter`, `savedFilterTicking`, `replacementFor` in
`frontend/src/lib/account-choice.ts`; `frontend/src/hooks/usePersistedAccountFilter.ts`;
`frontend/src/hooks/useLocalStorage.ts`; `NO_ACCOUNT_ID` in `frontend/src/lib/no-account.ts`.

## In the code:
- `offerAccounts(..., 'schedules', ...)` in `frontend/src/lib/account-choice.ts`, `filterScheduledTransactions` in `frontend/src/lib/bills-filters.ts`.
- `useAccountSwitcherPanel` in `frontend/src/components/accounts/picker/AccountSwitcherPanel.tsx`, `panel` on `EntitySwitcher`, `useBillsFilters`.
