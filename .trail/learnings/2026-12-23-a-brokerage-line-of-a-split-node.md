---
title: "A Brokerage line of a split settles in the split's own account, read through the split rather than stored on the trade"
author: Node
date: 2026-12-23
branch: claude/issue-3243
cost: { minutes: 135, tokens: 1650987 }
id: l-ae6c0208
scope: repo
status: active
src: agent
touches:
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
  - backend/src/i18n/locales/ja/errors.json
  - backend/src/i18n/locales/ko/errors.json
  - backend/src/i18n/locales/nl/errors.json
  - backend/src/i18n/locales/pl/errors.json
---

## Decided
Issue #3243 lets a split on any account buy or sell in one or several brokerage accounts. The trade's cash currency is the split account's, and readers derive it through the split instead of writing it on the trade.
A line that names no brokerage keeps meaning "the one linked to the investment cash account", so imported splits needed no data repair.
Whether a line holds its amount or its shares is not stored: the dialogs of one occurrence open every line as if its amount had been entered, so a monthly debit order needs only its price.
In the code: `backend/src/transactions/split-line-brokerage.ts`, `backend/src/securities/split-parent-account.util.ts`, `frontend/src/components/transactions/investment-line-amount.ts`, `docs/specs/money-investment-activities.md` section 6.

## Tried and ruled out
Writing the paying account into the trade's funding account column: every trade already embedded by an import would have needed a data migration, and the edit path refuses a funding account on such a row.
Keeping the exchange rate when a split is copied or moved to an account in another currency: the rate answered another day and another pair, and a stale 1 books the trade unconverted.
Searching only the share count for one that makes the entered amount: at large rates (JPY, IDR, VND) no eight-place count reaches it, so price and shares move together in their last places.

## Watch out
Lines of one split can trade in different brokerages, so a check must judge each account and security pair on its own, never every account against every security.
A delegate needs the grant on the brokerage even when the line leaves it out.
Several lines' looked-up rates arrive together in the split editor, so an update starts from the last committed lines and not from the render's.
