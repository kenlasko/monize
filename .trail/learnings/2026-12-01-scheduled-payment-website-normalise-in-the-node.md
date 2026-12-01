---
title: "Scheduled payment website: normalise in the DTO before the length bound"
author: Node
date: 2026-12-01
branch: claude/issue-2647
cost: { minutes: 27, tokens: 232084 }
touches:
  - e2e/docs-screenshots/bills-and-deposits.spec.ts
  - website/docs/bills-and-deposits.html
  - website/docs/images/bills-post-transaction.light.png
  - website/docs/images/bills-post-transaction.png
  - website/docs/images/scheduled-transaction-form.light.png
  - website/docs/images/scheduled-transaction-form.png
  - backend/src/scheduled-transactions/dto/create-scheduled-transaction.dto.spec.ts
  - backend/src/scheduled-transactions/dto/create-scheduled-transaction.dto.ts
  - frontend/src/components/scheduled-transactions/PostTransactionDialog.test.tsx
  - frontend/src/i18n/messages/de/scheduledTransactions.json
---

## Decided
- Issue #2647: `scheduled_transactions.payment_website VARCHAR(2048)` (migration 20261201150715), entity `paymentWebsite`, DTO validated like `CreatePayeeDto.website` (http(s) `@IsUrl`, `require_protocol: false`, `require_tld`, `""`/null clears). Support backup: `drop`.
- The DTO runs `@Transform(normalizeWebsite)` BEFORE `@MaxLength(2048)`, so the bound sees the stored value. Without it a schemeless 2041-2048 char address passes, grows by `https://` and 500s on the column. The payee and institution DTOs still bound the typed text (pre-existing, same 500).
- Form: the field sits in `renderTags` in `ScheduledTransactionForm`, a `md:grid-cols-2` row shared by all four modes; it sends `paymentWebsite?.trim() || null`. Client check is `looksLikeWebAddress` (`frontend/src/lib/external-url.ts`), also used by `InstitutionForm`; it refuses non-http(s) schemes but treats `host:8080` as a port.
- Post dialog: "Payment website: <site>" (neutral, since deposits and transfers carry the field too), built through `toSafeExternalUrl` + `externalUrlLabel`.

## Tried and ruled out
- `maxLength={2048}` on the input: `transaction-note.guard.test.ts` bans a numeric `maxLength` literal in the note forms (ScheduledTransactionForm is one). PayeeForm sets none either.

## Watch out
- `ALLOWED_COLUMNS.scheduled_transactions` in action-history.service.ts lacks `reference_number` and `payment_website`, so undoing a schedule edit does not restore either. Left alone (it is an allowlist; ask first).
- Docs screenshots: the e2e stack on ports 26470/26471 (moved PUBLIC_APP_URL/CORS_ORIGIN too) plus Playwright v1.65.1-noble with `--network host` worked first time; `-g "name|seed"` keeps the seed dependency.
