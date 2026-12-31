---
title: "Select All in the account picker should mean All Accounts, and unticking a filter's last account keeps the filter"
author: Ken
date: 2026-12-31
branch: fix/account-picker-critique
cost: { minutes: 29, tokens: 201637 }
id: l-a5e9ea89
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/accounts/picker/AccountPickerList.tsx
  - frontend/src/components/ui/MultiSelectList.tsx
  - website/docs/images/account-picker-filter.light.png
  - website/docs/images/account-picker-saved.png
---

## Decided
- Ken (2026-12-30) chose these after a design critique of the account picker (25/40, 42 findings). Not built yet when this was written.
- Select All with no search and no criteria on means All Accounts, because the picker does not list every account that All Accounts counts (investment accounts on Income vs Expenses), so the two gave different totals with nothing to explain it. A place that can only hold a fixed list still ticks each account.
- Unticking the last account a filter matches keeps the filter and the last figures until something is ticked, and says so. It used to clear the filter and show every account.
- The first round covers the 5 major findings and the quick wins in the same files, and fixes shared controls at their source (popover outline, placeholder colour, dark segment contrast) instead of only in the picker.

## Tried and ruled out
- Offered and not chosen: keeping Select All with a line explaining the gap, or removing it; showing "No accounts" after the last untick; all 42 findings at once.

## Watch out
- `ring-opacity-5` does nothing in Tailwind v4, so the popover outline is solid black in light mode; the class is in both `MultiSelect.tsx` and `Combobox.tsx`.
- The demo data has no closed account, so the picker's Status criterion never shows there.
- The impeccable overlay cannot load in the app: the page's Cross-Origin-Embedder-Policy blocks its script.

In the code: `changeTicks` in `frontend/src/components/accounts/picker/AccountPickerList.tsx`, `handleSelectAll` in `frontend/src/components/ui/MultiSelectList.tsx`; the findings are in the newest `accountpickerlist` file under `.impeccable/critique/`.
