---
title: "Issue #2714: deduction rule dialog does not scroll on mobile"
author: Node
date: 2026-12-03
branch: claude/issue-2714
cost: { minutes: 2, tokens: 68673 }
touches:
  - frontend/src/app/taxes/payroll-deductions/page.test.tsx
  - frontend/src/app/taxes/payroll-deductions/page.tsx
---

## Decided
Removed `allowOverflow` from the Modal in `frontend/src/app/taxes/payroll-deductions/page.tsx`. `allowOverflow` makes the panel `overflow-visible` under a `max-h-[calc(100dvh-2rem)]` cap, so a tall form is clipped and cannot scroll, which hides Save/Cancel. The form's dropdowns already portal (`Combobox usePortal`, `InfoTooltip usePortal`), so the flag was not needed. Added a regression test in the page's `page.test.tsx` (dialog has `overflow-y-auto`, not `overflow-visible`).

## Tried and ruled out
Making the Modal itself scroll or changing `Modal.tsx`: unnecessary, the defect was the caller's flag. Other `allowOverflow` users (tag-form dialogs, MergePayeeDialog) were left alone as a separate concern.

## Watch out
The worktree has no `node_modules`; run `npm ci --ignore-scripts` in `frontend/` before vitest, otherwise `npx vitest` fails with MODULE_NOT_FOUND from `vitest.config.ts`. The page test stubs the form via `next/dynamic`, so the test asserts on the Modal panel classes only. Not checked in a real browser: whether `DateInput`'s calendar popup still renders fine without the flag.
