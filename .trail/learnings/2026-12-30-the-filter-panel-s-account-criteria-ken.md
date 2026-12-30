---
title: "The filter panel's account criteria are all in view, and Bills and Deposits and the Transactions account menu use the same account filters"
author: Ken
date: 2026-12-30
branch: feat/account-filters-everywhere
id: l-b191e37e
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/filters/AccountFilterFields.tsx
  - frontend/src/components/accounts/picker/AccountSwitcherPanel.tsx
  - frontend/src/lib/bills-filters.ts
  - frontend/src/lib/bills-filters-storage.ts
  - frontend/src/lib/account-choice.ts
  - frontend/src/components/ui/EntitySwitcher.tsx
---

## Decided
- Ken (2026-12-30) asked for institution and account type to be pills in the filter panel and for tax treatment to be the same segmented selector as Schedule type, because three dropdowns hid the choices behind a click. Status and tax show how many accounts each choice leaves.
- The account section of the Bills & Deposits filter panel is given every account the reader has, closed ones included and an investment pair as one. Saved account filters are named, put on and replaced against that list, so a list holding only accounts with a schedule would name a filter wrongly and lose its other accounts when it is replaced.
- A schedule is matched on either half of an investment pair, because a scheduled investment is stored on the brokerage half and a bill or transfer on the cash half.
- Typing in the search box still suggests only accounts some schedule is on, because any other suggestion would empty the list.
- A deleted institution stays in the filter as "Unknown" and can be taken off. Dropping it would make a saved filter show everything.
- Ken pointed out that the caret menu beside the account's name on Transactions had been left out of the account picker work. It now lists the saved account filters and has the word "Filter" with the same criteria, in the panel, its folded bar and the phone header.
- That menu's rows keep switching in one click and have no tick boxes, because the panel exists for one account only: ticking a second would take the menu away under the reader. "Show these N accounts" puts every match on the page instead.
- The Bills & Deposits filters are dropped on a switch to another person's finances and handed to their owner at sign-in, because that is how the other pages' remembered values work.

## Tried and ruled out
- An owner id stored beside the Bills & Deposits filters: main gained one mechanism for every page's values at the same time, and two that decide the same thing would drift apart.
- Reducing the accounts with `registerAccounts`, as Transactions does: it drops the brokerage half, so scheduled investments could not be filtered at all.
- Using the multi-account picker as it is in the caret menu, as Investments does: Investments names any number of accounts in its title, while the Transactions panel goes as soon as there are two.

In the code: `OptionPills` and `segmentClass` in `frontend/src/components/filters/AccountFilterFields.tsx`; `offerAccounts(..., 'schedules', ...)` in `frontend/src/lib/account-choice.ts`; `filterScheduledTransactions` in `frontend/src/lib/bills-filters.ts`; `useAccountSwitcherPanel`, and `panel` on `EntitySwitcher`; `BILLS_FILTER_KEYS` in `IDENTITY_SCOPED_LOCAL_KEYS`.
