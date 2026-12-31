---
title: The What If hint about paying extra on a loan leaves out paid-off loans and loans shared by someone else
author: Node
date: 2026-12-31
branch: claude/issue-3477
cost: { minutes: 32, tokens: 172294 }
id: l-c6ad941c
scope: repo
status: active
src: agent
touches:
  - docs/specs/bills-what-if.md
  - frontend/src/components/bills/what-if/WhatIfLoanHint.tsx
  - frontend/src/components/bills/what-if/WhatIfPlanner.test.tsx
  - frontend/src/components/bills/what-if/WhatIfPlanner.tsx
  - frontend/src/i18n/messages/de/bills.json
  - frontend/src/i18n/messages/en/bills.json
  - frontend/src/i18n/messages/es/bills.json
  - frontend/src/i18n/messages/fr/bills.json
  - frontend/src/i18n/messages/hi/bills.json
  - frontend/src/i18n/messages/id/bills.json
---

## Decided
- Issue #3477: the What If? subheading on Bills & Deposits links each open loan or mortgage that still owes to its account page, where the Overpayment Simulator is. It shows with the planner closed too, and sits under the bar's button because links cannot go inside a button.
## Tried and ruled out
- Every open loan: a paid-off one has no simulator on its page.
- Lines of credit: their page has no Overpayment Simulator.
- Loans shared by somebody else: from reading the code (not run), the rate history is looked up under the reader's own user id, so the page of a shared loan cannot load it and the link would lead to an error.
## Watch out
- If shared loans get a working page, take their exclusion out of the hint.

In the code: `frontend/src/components/bills/what-if/WhatIfLoanHint.tsx`, `verifyLoanAccount` in `backend/src/loan-rate-changes/loan-rate-changes.service.ts`.
