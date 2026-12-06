---
title: "Payroll deductions task cleanup: E2E smoke, and the e2e Docker stack does run here"
author: Node
date: 2026-12-06
branch: claude/issue-2849
cost: { minutes: 16, tokens: 108014 }
touches:
  - docs/future-plans/payroll-deductions-tasks.md
  - e2e/helpers/factories.ts
  - e2e/tests/payroll-deductions.spec.ts
  - docker-compose.e2e.yml
  - scripts/e2e-playwright.sh
---

## Decided
- The "translations of every locale" task was already done; checked by flattening every catalog and comparing payroll/taxes keys against en. The only matches are cognates (Total, Actions, Date), so no catalog edits.
- E2E smoke lives in e2e/tests/payroll-deductions.spec.ts: landing link, create via form, year-to-date toggle, delete. Added createPayrollDeductionRule and categoryId split lines on createScheduledTransaction.

## Tried and ruled out
- Plain `docker compose -f docker-compose.e2e.yml up`: backend exits 134 (heap OOM in nest build at Node's default ~2GB heap). An uncommitted override file in /tmp setting services.backend.environment.NODE_OPTIONS=--max-old-space-size=4096, passed as a second -f, fixes it. Total build and boot time is a few minutes.

## Watch out
- scripts/e2e-playwright.sh runs in a rootless container that cannot mkdir e2e/test-results (EACCES): pre-create it with chmod 777 (and e2e/ temporarily). The leftover files cannot be deleted from the host; they are gitignored.
- The rule form's category field is a Combobox whose label is not associated with its input and whose options have no role=option: use getByPlaceholder('Select a deduction line'), then getByText(name, {exact:true}). The bill field is a native select (getByLabel + selectOption).
- e2e/ has no tsc or prettier gate; factories.ts already fails the frontend prettier config on main.
