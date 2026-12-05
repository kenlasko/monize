---
title: "Issue #2799: undated quote on Sunday-Thursday exchanges"
author: Node
date: 2026-12-05
branch: claude/issue-2799
cost: { minutes: 3, tokens: 34243 }
touches:
  - backend/src/securities/providers/trading-date.util.spec.ts
  - backend/src/securities/providers/trading-date.util.ts
  - backend/src/securities/security-price.service.ts
---

## Decided
getTradingDateFromQuote takes an optional exchange code; TADAWUL, QSE and CAI use a Sunday-Thursday fallback week. The two call sites in security-price.service.ts pass security.exchange.

## Tried and ruled out
Changing the provider-level getTradingDate wrappers: they have no exchange in scope, so they stay Monday-Friday.

## Watch out
A fresh worktree needs npm ci --ignore-scripts before jest runs. Use TZ=UTC for the tests.
