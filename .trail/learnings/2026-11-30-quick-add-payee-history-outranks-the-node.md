---
title: "Quick Add: payee history outranks the register account; phone button row"
author: Node
date: 2026-11-30
branch: claude/issue-2630
cost: { minutes: 12, tokens: 136255 }
touches:
  - docs/frontend/screens-and-dialogs.md
  - frontend/src/app/ui-styles-entry.css
  - frontend/src/components/transactions/quick-add/QuickAddDialog.test.tsx
  - frontend/src/components/transactions/quick-add/QuickAddDialog.tsx
  - frontend/src/components/ui/FormActions.test.tsx
  - frontend/src/components/ui/FormActions.tsx
  - frontend/src/components/ui/SplitSubmitButton.test.tsx
  - frontend/src/components/ui/SplitSubmitButton.tsx
  - backend/src/transactions/quick-add/quick-add-fill-accounts.util.ts
  - backend/src/transactions/quick-add/quick-add-interpret.service.spec.ts
---

## Decided
- #2630 reversed the earlier order in `defaultAccount` (`backend/src/transactions/quick-add/quick-add-fill-accounts.util.ts`): the payee's most frequent recent account now wins over `contextAccountId` (the register's single filtered account). The context account is the first alternative, then the payee's other history accounts, and it is still the default when the payee has no usable history (new payee, closed accounts only, transfers).
- Phone layout of a form's button row: `FormActions` `fillOnPhone` (flex-wrap + gap-3, `max-sm:*:flex-1` on the children, submit `max-sm:min-w-full` = `PHONE_FULL_LINE` from `SplitSubmitButton.tsx`). `SplitSubmitButton` `fillOnPhone` grows the submit half and makes the menu `max-sm:left-0 max-sm:w-auto` so it spans the button. Quick Add opts in; other forms are unchanged.

## Tried and ruled out
- A 2-column grid for the row: leaves Cancel at half width when a form has no secondary action; flex-wrap with min-width 100% on the submit is generic.
- `flex-1` plus `basis-full` on the submit: both set flex-basis-ish properties with equal specificity, order-dependent; `min-width: 100%` forces the wrap without a conflict.

## Watch out
- The off-left menu came from `justify-end` overflow: a right-aligned flex row wider than a phone spills to the left, and the menu is `right-0 w-72`.
- Pebble's phone CSS for `.ui-qa-actions` (ui-styles-entry.css) now sets only grid placement and gap; wrapping comes from `fillOnPhone`.
