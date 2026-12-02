---
title: Investment description as cash payee preference (issue 2663)
author: Node
date: 2026-12-02
branch: claude/issue-2663
cost: { minutes: 3, tokens: 101389 }
touches:
  - backend/src/backup/support-backup/support-backup-rules.ts
  - backend/src/import/import-investment-processor.service.ts
  - backend/src/import/mny/writers/write-investments.ts
  - backend/src/securities/investment-cash-payee-preference.ts
  - backend/src/securities/investment-cash-payee.guard.spec.ts
  - backend/src/securities/investment-cash-payee.util.spec.ts
  - backend/src/securities/investment-cash-payee.util.ts
  - backend/src/securities/investment-transactions.service.ts
  - backend/src/users/dto/update-preferences.dto.ts
  - backend/src/users/entities/user-preference.entity.ts
---

## Decided
- One resolver, `resolveInvestmentCashLegText` (securities/investment-cash-payee.util.ts), decides payee and description of a linked cash row; the preference is read with `isDescriptionCashPayeeEnabled(manager, userId)`. Native service, QIF/CSV processor and .mny writer call it; bulk, scheduled, AI, MCP and receipts go through the native service.
- On with a description: payee = description (cut to 255), description = generated label. Money's own payee in the .mny writer still wins.
- Column `user_preferences.investment_description_as_cash_payee`; also add it to support-backup-rules (`keep`).

## Tried and ruled out
- Running tests: worktree had no node_modules, so nothing but i18n scripts ran. CI is the first real run.

## Watch out
- Adding a required field to the frontend UserPreferences type breaks typed test fixtures (ProtectedRoute, Notifications, Security, Preferences tests).
- Running prettier on backend/src/securities rewrites two HTML fixtures; revert them.
- The cash-payee guard spec now scans for `resolveInvestmentCashLegText`, not the formatter.
