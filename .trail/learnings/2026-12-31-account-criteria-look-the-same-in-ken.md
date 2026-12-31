---
title: "Account criteria look the same in the filter panel, the account pickers and the account menu, and the panel's start folded"
author: Ken
date: 2026-12-31
branch: feat/account-picker-pills
id: l-44e85307
scope: repo
status: active
replaces: l-b191e37e
src: agent
touches:
  - frontend/src/components/accounts/shared/AccountFacetSegments.tsx
  - frontend/src/components/filters/AccountFilterFields.tsx
  - frontend/src/components/reports/ReportAccountMultiSelect.test.tsx
  - frontend/src/components/reports/ReportAccountMultiSelect.tsx
---

## Decided
- Ken (2026-12-30) asked for the pills and the tax selector in the account picker and in the menu beside the account's name too, not only in the filter panel, because the same choice should not be tick boxes in one place and pills in another. Status got the selector as well, so that no criterion is left with tick boxes.
- Ken asked for Institution, Account type and Tax treatment to start folded in the filter panel, because all three open push the account list out of view. This takes over from the earlier decision to keep all criteria in view. Each folded row says what is set, or "Any", so a filter in force is never hidden. The open/closed selector stays in view.
- Ken asked for the picker's Institution, Type and Tax buttons to span the picker's width, because packed to the left they leave a ragged gap.
- Pressing the tax or status choice that is already on does nothing, because in a picker every change of criteria ticks all matches again and would undo accounts the reader had unticked by hand.
- In the narrow menus a choice of the selector that does not fit goes on a line below, because German and Spanish labels are wider than the 288 pixel account menu.
- The rest of the earlier learning still holds: the Bills & Deposits panel is given every account, a schedule matches on either half of an investment pair, a deleted institution stays as "Unknown", and the account menu's rows switch in one click without tick boxes.
- The report account picker tells the page about a tick 350 ms late, and the page then hands the same choice back. The picker took that for an outside change, put its ticks back to it and cancelled the next tick if that was already made, so a tick made at that moment was lost. It now remembers what it told last and leaves the ticks alone when that comes back.
- This was the cause of the Investments page test "narrows the page to more than one account from the pinned picker" failing now and then in CI, because a loaded machine widens that moment. It failed 2 of 12 runs on main's code too.

## Tried and ruled out
- Equal thirds for the tax selector: the long label breaks over three lines.
- Passing only the names that are known to the folded row's summary: a filter with deleted institutions read as fewer than it holds, so the real count goes in beside the names.

In the code: `AccountTaxSegments` and `AccountStatusSegments` (with `wrap`) in `frontend/src/components/accounts/shared/AccountFacetSegments.tsx`; `AccountCriteriaChips.tsx` for the picker and the account menu; `Criterion` in `frontend/src/components/filters/AccountFilterFields.tsx`; `OptionPills`.
- Rerunning the CI job as a flake: the test was right, and a reader could lose a tick the same way.

In the code: `told` in `frontend/src/components/reports/ReportAccountMultiSelect.tsx`; the test "keeps a tick made before the parent hands back the one it was told" beside it.
