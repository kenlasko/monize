---
title: "The transactions filters should first stop showing wrong information, amounts should ignore the sign, and Back is broken only in a real browser"
author: Ken
date: 2026-12-28
branch: main
cost: { minutes: 21, tokens: 271773 }
id: l-76caf840
scope: repo
status: active
src: agent
touches:
  - frontend/src/hooks/useTransactionFilters.ts
  - frontend/src/components/transactions/TransactionFilterPanel.tsx
  - frontend/src/components/ui/FilterPanelHeader.tsx
---

## Decided
Ken (2026-12-28) chose these after a design critique of the transactions page filters (19/40).
- Fix the wrong information first: Back not restoring the filters, totals above the list that ignore some filters, saved periods that keep old dates, missing or miscounted chips, old rows left after a refused or failed request, and the empty message that tells a filtered reader to create a transaction.
- The amount filter ignores the sign, so 20 to 30 finds purchases and deposits as the search syntax already does, with an In / Out / Either choice to narrow it.
- Clicking a category in a row keeps the other filters, as payee, tag and date clicks do.
- Layout: only make the dates and amounts readable at laptop widths. Everything else stays where it is.

In the code: findings F1, F2, F4, F6, F7, F8, F9, F15 (first), F3 (amounts), F17 (category click) and F10 (clipping) in `.impeccable/critique/2026-12-28T16-31-06Z__s-transactions-transactionfilterpanel-tsx-c1959a8e.md` (git-ignored, on Ken's machine).

## Tried and ruled out
Offered and not chosen: fixing only the Back button, taking all 13 major problems at once (keyboard and screen reader support in the pickers and the phone layout are recorded, not approved), keeping signed amounts with a hint, and moving Search to the panel's header line. Ken picked from options and gave no reasons.

## Watch out
- Back and Forward change the URL but not the filters since 2026-12-24 (in v1.24.2 and v1.24.3), while the unit tests pass. In a real browser React finishes the router's update between the router's Back listener and the page's, so the page finds the URL already recorded and thinks nothing changed. A synthetic event fired from a test runs both listeners in one step and never shows it, so the regression test has to be a real-browser one. The early return exists so that closing a dialog does not reset a preset period; keep that working.
- Links and saved filters may already hold negative amounts, so ignoring the sign needs a plan for them.
- The host here cannot start Chromium (missing system libraries). Running the scripts inside the Playwright image that matches the version in e2e, on the host network, works.

In the code: `syncedQueryRef` and `handlePopstate` in `frontend/src/hooks/useTransactionFilters.ts`, commit fac8c75939.
