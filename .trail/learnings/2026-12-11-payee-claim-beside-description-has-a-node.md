---
title: Payee claim beside Description has a 280px minimum (issue 2992 review)
author: Node
date: 2026-12-11
branch: claude/issue-2992
cost: { minutes: 20, tokens: 71111 }
touches:
  - docs/frontend/tables-and-registers.md
  - e2e/helpers/factories.ts
  - e2e/tests/transactions-description-column.spec.ts
  - frontend/src/components/transactions/register-columns.guard.test.ts
  - frontend/src/components/transactions/register-columns.ts
  - frontend/src/components/transactions/useRegisterDescriptionFit.test.tsx
  - frontend/src/components/transactions/useRegisterDescriptionFit.ts
---

## Decided
- `REGISTER_PAYEE_PRIORITY_SHARE` (register-columns.ts) is `max(280px, 20cqw, 100cqw - 1250px)` from 900px. 20cqw alone is narrower than the payee cell's own 240px floor below 1500px and cut long Compact/Dense payees to ~200-236px so Description could show. With the 280px minimum, where the claim leaves Description no room the table overflows and `useRegisterDescriptionFit` drops Description: Description only gets what the payee does not need.
- `nextDescriptionSqueeze` (useRegisterDescriptionFit.ts) retries a squeeze on widening by the step, and on narrowing only across a tier breakpoint from `PRIORITY_MIN_WIDTH_PX` (Tags 1280, Ref #/Attachments 1536). Narrowing within a tier never adds room, and each retry re-renders every row.
- e2e/tests/transactions-description-column.spec.ts is the real-layout check (jsdom stubs every measurement).
## Tried and ruled out
- Checking the payee claim with the Account column showing: there Description only finds room from ~1600px, where 20cqw is already >= 280px, so the test passed on the broken cap too. A single account (no Account column) puts Description at ~1280-1366px, where it bites.
- Asserting "no overflow" at every width: below ~1150px the register overflows with no Description drawn at all (the always/high columns' min-content); that predates this change. Assert only while Description is drawn.
## Watch out
- The earlier learning for this issue (register-description-column-is-measured) lists e2e/scratch2992 files under touches; they were throwaway measurement files, never committed. The real files are register-columns.ts, useRegisterDescriptionFit.ts, TransactionList.tsx, TransactionRow.tsx.
- `getByRole('columnheader', { name: /account/i })` also matches Status (its tooltip says "Unreconciled"); use the exact name.
