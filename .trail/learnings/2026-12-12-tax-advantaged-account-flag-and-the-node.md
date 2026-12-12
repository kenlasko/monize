---
title: Tax-advantaged account flag and the CT-7 Tax Summary transfer rule (issue 3002)
author: Node
date: 2026-12-12
branch: claude/issue-3002
cost: { minutes: 72, tokens: 394340 }
touches:
  - frontend/src/i18n/messages/de/accounts.json
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/es/accounts.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/fr/accounts.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/hi/accounts.json
  - frontend/src/i18n/messages/hi/reports.json
  - frontend/src/i18n/messages/id/accounts.json
  - frontend/src/i18n/messages/id/reports.json
---

## Decided
- Issue #3002 work was added on top of origin/feat/category-tax-groups (PR #3003) by resetting the empty worker branch onto it, as the owner asked; the branch is not rebased on main.
- Rule lives inline in getTaxSummary's two transfer UNION arms: a DEDUCTIBLE/CREDIT leg whose own account (`a`) is flagged is dropped in SQL; one whose other account (`da`: linked row's account for a whole row, `ts.transfer_account_id` for a split line, joined with `da.user_id = $1`) is not flagged comes back `transfer_uncounted` and summarizeTaxRows counts it into `uncountedTransferCount`. Other treatments keep the outgoing-leg rule.
- Cross-owner transfers: not counted, included in the note.
- Money import does not map the flag: `ACCT.fTaxRel` and `ACCT.fRetirement` exist in every fixture edition but are false on every row; recorded in docs/ms-money-data-model.md.
- Demo RRSP and TFSA pairs are flagged so the demo deduction stays.

## Tried and ruled out
- A first account-form toggle placement inside the favourite/net-worth flex row: too cramped for the hint; it is its own full-width row now.

## Watch out
- AccountForm's new-account `accountType` was unset while the native select showed Chequing, so type-dependent UI stayed hidden; the default is now 'CHEQUING'.
- Account undo restores one row via undoSimpleEntity; a field synced across an investment pair must be copied to the partner in undoAccount (done for is_tax_advantaged; name/icon/currency still are not).
- An incoming split line's counterpart row links to the split parent, so `lt.account_id` is the parent's account; the integration test covers it.
- Frontend `test:changed` against origin/main sweeps the whole feature branch; use TEST_CHANGED_BASE=<feature head>.
- Building the e2e backend and frontend images in parallel crashed buildkit; build them one at a time.
