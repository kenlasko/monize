# GIC Support: Agent Task List

> Companion to [`gic-support.md`](./gic-support.md) (the design). Dan owns A, B1, C and D; Boileau owns B2 and F. One branch and one PR per letter; mark a task done by checking its box and noting the PR.

## How to use this list (read first, every session)

- **Read** `AGENTS.md`, the `CLAUDE.md` of each layer touched, then the design. Re-locate code by symbol, never by line.
- **Stay in the task's scope.** Report an unrelated defect instead of fixing it.
- **Section 4 of the spec is the shared contract.** Where a task says "design section" 4 to 7, read `docs/specs/term-deposits.md`. Agree a change to it in issue 3394 before coding it.
- **Trail:** search `.trail/learnings` before each task, and save a learning when a discovery would help the other workstream. Generic technical facts only, never personal data.
- **Examples and tests use invented deposits.**
- **Test first** for every rule and figure in design sections 4 to 6.
- **Every PR ends with:** the layer checks in `AGENTS.md`; review passes (three for A, D and F, which touch the database or money; one for the others); a test on a local copy with restored data; English strings plus the pseudo-locale, then every other locale as the last commit; the user guide page and `npm run docs:build`; the PR template with issue 3394 linked.

## Task graph

| ID | Task | Depends on | Status |
|----|------|-----------|--------|
| S1 | Post the design to issue 3394; settle the open points | -- | [x] approved 2026-12-30 |
| S2 | `docs/specs/term-deposits.md`; it is the first commit of PR A | S1 | [x] |
| A1 | `term_deposits`: migration, schema, entity, backup, demo reset | S2 | [x] PR 3452 |
| A2 | `TermDepositsService`, DTO, undo, default asset class, no price lookup | A1 | [x] PR 3452 |
| A3 | Form section and the terms on the security page | A2 | [x] PR 3452 |
| B1a | Interest calculator (pure) | S2 | [ ] |
| B1b | Read model and endpoint for one security | A2, B1a | [ ] |
| B1c | GIC card on the security page | B1b, A3 | [ ] |
| B2 | Register: list endpoint and page (Boileau) | A | [ ] |
| C1 | Reminder producer, copy, preference label | A2 | [ ] |
| D1 | Undo of a renewal: investigate, agree the behaviour | A2 | [ ] |
| D2 | Payout and renewal: resolver, preview, write | B1b, D1 | [ ] |
| D3 | Payout or renew dialog | D2, B1c | [ ] |
| F1 | Terms on a deposit account, in the register and the reminders (Boileau) | B2, C1 | [ ] |
| F2 | Renewal of an account-held deposit (Boileau) | F1 | [ ] |
| G1 | AI and MCP fields, if the maintainer raises the size cap | A2 | [ ] optional |

## PR A -- GIC terms (step 2)

Branch `feat/gic-terms`.

### A1 -- Table

**Files:** a new migration named with the UTC timestamp, `database/schema.sql`, `backend/src/term-deposits/entities/term-deposit.entity.ts` (new), `backend/src/backup/export-table-queries.ts`, `backend/src/backup/backup-format.ts`, `backend/src/backup/restore-plan.ts`, `backend/src/backup/restore-references.ts`, `backend/src/backup/restore-wipe.ts`, `backend/src/backup/support-backup/support-backup-rules.ts`, `backend/src/database/demo-clear.ts`.

- Design section 4, with the RLS policy and enable in the same file. `security_splits` (PR 3331) is the pattern to follow.
- `previous_id` is restored after the rows exist. `contract_number` is dropped from a support backup, because it identifies the holder.
- **Acceptance:** `npm run migration:lint`, `scripts/verify-schema.sh`, `node scripts/check-migration-prefixes.mjs`; every CHECK refuses its bad row; another user's rows are invisible under RLS enforcement; a backup round trip keeps terms and links; a backup from before the table still restores.

### A2 -- Write rules

**Files:** `backend/src/term-deposits/term-deposits.service.ts`, its module, rules and specs (new), `backend/src/securities/securities.service.ts`, `backend/src/securities/dto/create-security.dto.ts`, `backend/src/securities/security-references.ts`, `backend/src/action-history/action-history.service.ts`, `backend/src/securities/provider-priced.util.ts`, `backend/src/securities/provider-priced.guard.spec.ts`.

- `termDeposit` on a security create or update: omitted is unchanged, null removes, any subset of fields is accepted. The security and its terms commit together.
- PR A accepts security-held terms only. The service takes a source argument so F1 can add the other.
- Default asset class on create only, when both dates are known and no allocation was sent.
- `isPricedByQuoteProvider` returns false for a GIC. Check that every caller, including partial selections and raw SQL paths, supplies the type.
- **Acceptance:** maturity date alone; reversed dates; compounding with periodic payment is stored but gives no figures; terms on another type refused; type change both ways; undo and redo of each; manual refresh and backfill send no request for a GIC; a GIC with no terms saves as it does today.

### A3 -- Form and page

**Files:** `frontend/src/components/securities/GicDetailsFields.tsx` and its test (new), `frontend/src/components/securities/SecurityForm.tsx`, `frontend/src/components/securities/securityFormModel.ts`, `frontend/src/components/securities/detail/SecurityAboutCard.tsx`, `frontend/src/types/investment.ts`, `website/docs/investments.md`.

- Use `DateInput`, `NumericInput` and `Select`. Send terms only when they changed, so an older server accepts the save.
- **Acceptance:** create, edit and clear; the default class appears and can be changed; an existing "Other" security switched to GIC keeps its allocation.

## PR B1 -- Accrued interest and value at maturity

Branch `feat/gic-interest`.

### B1a -- Calculator

**Files:** `backend/src/term-deposits/term-deposit-interest.ts` and its spec (new).

- Pure functions: principal, terms and date in; accrued, next payment, total interest and value at maturity out. `ExactDecimal`, no floating point. Nothing in it knows whether the deposit is a security or an account, so F1 reuses it.
- **Acceptance:** examples A to J to the cent; payments sum to the total for every frequency; month ends, February 29, issue on the 31st, the issue day, the day before maturity, maturity and after.

### B1b -- Read model

**Files:** `backend/src/term-deposits/term-deposit-figures.service.ts` and its spec (new), `backend/src/securities/securities.controller.ts`, `backend/src/securities/securities.module.ts`, `docs/system-invariants.md`.

- `GET /securities/:id/gic`: terms, per-account principal and figures, as-of date, and a reason beside every null.
- **Acceptance:** design section 5.2 row by row; two accounts; another user's security is a 404; the portfolio summary and net worth are identical before and after terms are added (INV-GIC-002).

### B1c -- Card

**Files:** `frontend/src/components/securities/detail/SecurityGicCard.tsx` and its test (new), `frontend/src/app/securities/[id]/page.tsx`, the securities API client, `website/docs/investments.md`.

- Shows the server's figures only. States: no terms, open, matured, unknown with its reason, failed request.

## PR B2 -- Register (Boileau)

- `GET /term-deposits` as in design section 4.1, and a read-only page. Synthetic data in every example and test.
- **Acceptance:** one row per position; each status; blank rate and blank principal shown as unknown; unknown dates last; a redeemed GIC keeps its original principal; a security reused for several GICs shows only the last one's; a renewed term in history with its links; two currencies never added together; a delegate with one of two accounts sees one, and no trace of a linked term they may not see; no figure in net worth or the portfolio summary changes (INV-GIC-006).

## PR C -- Reminders

Branch `feat/gic-reminders`.

### C1 -- Producer

**Files:** `backend/src/term-deposits/term-deposit-notification.service.ts` and its spec (new), `backend/src/notification-center/entities/notification.entity.ts`, `backend/src/notifications/notification-email-copy.ts`, `frontend/src/types/notification.ts`, `frontend/src/hooks/useNotificationCopy.ts`, the category label, `docs/cron-jobs.md`, `backend/eslint.config.mjs` (`WITH_CONTEXT_ALLOWLIST`, a reviewed addition).

- Types `GIC_MATURITY_SOON` and `GIC_MATURITY_UNBOOKED` (30 characters at most). Keys `gic:soon:<mark>:<account>:<security>:<maturity>` and `gic:unbooked:<account>:<security>:<maturity>`.
- A GIC first entered inside a window gets the nearest reminder only, not both.
- The unbooked key must survive `NotificationService.purgeOld`, as the bond one does.
- **Acceptance:** 31, 30, 8, 7, 1 and 0 days before and 1 day after; a missed day; a second run raises nothing; a changed maturity date raises again; a redeemed GIC raises nothing.

## PR D -- Payout or renew

Branch `feat/gic-renewal`. Writes transactions.

### D1 -- Undo

Read how `linkedGroupLegs` is undone and redone, then write down what Undo does with the new security and the old one's inactive state. If the history service cannot do it in one entry, propose the smallest extension to the maintainer first. No code.

### D2 -- Write path

**Files:** `backend/src/term-deposits/term-deposit-renewal.service.ts`, its resolver, DTO and specs (new), `backend/src/securities/securities.controller.ts`, an integration spec.

- `POST /securities/:id/gic/renew` and its preview, one resolver. Copy the lock, `outerWrite`, `createdAt` and after-commit structure of `EmployeeOptionsService.exercise`.
- **Acceptance:** each row of design section 6.1 with cash, holdings and cost checked; final interest counted once as income; a monthly-pay GIC renewed with its interest (10,000.00 to 10,350.00) writes no second copy of the interest already paid; an at-maturity GIC with interest recorded monthly prefills only the rest; a row on the issue date is left out; zero realized gain; an existing symbol, a missing rate or a failed purchase leaves nothing written; double submit writes once; two accounts holding one GIC, each renewed on its own; undo and redo.

### D3 -- Dialog

**Files:** `frontend/src/components/securities/GicRenewalDialog.tsx` and its test (new), `frontend/src/components/securities/detail/SecurityGicCard.tsx`, `website/docs/investments.md`, a Playwright spec.

- Shows the preview before saving. The reminder's link opens the security page with the dialog available.

## PR F -- Account-held deposits (Boileau)

- **F1:** the account source in `TermDepositsService`, the terms on the account form, those rows in the register and the reminders. No ledger rows.
- **F2:** design section 6.2. Same account and successor account; two overlapping deposits in one account, where closing one leaves the other active; interest added to the deposit and interest paid to cash; an imported interest row is never written again; undo; double submit.
