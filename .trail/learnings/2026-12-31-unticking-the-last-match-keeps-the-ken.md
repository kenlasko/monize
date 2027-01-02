---
title: "Unticking the last match keeps the account filter, Select All means All Accounts, and saved filters keep one Delete"
author: Ken
date: 2026-12-31
branch: fix/account-picker-critique
cost: { minutes: 83, tokens: 464610 }
id: l-59dfb828
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/accounts/picker/AccountPickerList.tsx
  - frontend/src/components/accounts/picker/AccountFilterFoot.tsx
  - frontend/src/components/reports/ReportAccountMultiSelect.tsx
  - frontend/src/components/ui/ConfirmDialog.tsx
---

## Decided
Ken (2026-12-30), after the critique of the account picker: unticking the last account of a filter leaves the filter and the last figures in place until something is ticked, because falling back to every account showed a very different total mid-edit. Select All names no accounts, so its figures equal All Accounts, which also counts accounts the list leaves out. Places where no choice means only some accounts (cash flow forecast, Sankey) and fixed lists still tick each one. Delete asks first.

## Tried and ruled out
A delete button on every saved filter's line. Ken first said there seemed to be no way to delete a saved filter, then said not to add a new delete option: the one Delete at the foot of the picker, for the filter in use, stays the only one.

## Watch out
The multi-select button is announced as "Filter by account: All Accounts", so a test finds it by a pattern, not the bare name.
In the code: a confirmation opened from a menu needs `overMenu` on `ConfirmDialog`; without it the dialog draws under the menu and a press in it closes the menu.
On a loaded machine WhatIfPlanner, AccountSwitcherPanel and TransactionFilterControls specs fail in bursts (up to 21 of 73), on main as well: alternate runs with main before blaming a change.
