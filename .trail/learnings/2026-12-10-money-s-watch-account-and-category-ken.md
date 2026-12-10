---
title: "Money's watch account and category roots are told apart by their handles, not their names or shape alone"
author: Ken
date: 2026-12-10
branch: fix/mny-money2000-import-2975
cost: { minutes: 39, tokens: 376989 }
id: l-f0a052f0
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/import.json
  - frontend/src/i18n/messages/es/import.json
  - frontend/src/i18n/messages/fr/import.json
  - frontend/src/i18n/messages/hi/import.json
  - frontend/src/i18n/messages/id/import.json
  - frontend/src/i18n/messages/it/import.json
  - frontend/src/i18n/messages/ja/import.json
  - frontend/src/i18n/messages/ko/import.json
  - frontend/src/i18n/messages/nl/import.json
  - frontend/src/i18n/messages/pl/import.json
---

## Decided
- Money 2000's unflagged watch account (German "Anlagefavoriten", fWatch false) is recognised only as the file's FIRST account (lowest hacct) with the watch shape: open investment account, no companion, zero opening balance, no TRN or LOT row. Every watch account measured (Money 2000, 2001, 2002, 2008, CD-redemption sample) is hacct 1: Money creates it with the file.
- Category roots are hcat 130 (income) and 131 (expense) in all seven files measured, in English, Spanish and German, Money 99 to 2008. The side of a root is decided by a clear vote of its typed categories, then its localised name, then that handle, then as the opposite of the other root. Two roots on the same side are settled by the handles or not at all.

## Tried and ruled out
- Recognising the watch account by shape alone, flagging when exactly one account matched: a Money 2000 file whose watch account holds rows, beside an empty brokerage the user just opened, made the user's account the only match, imported excluded from net worth.
- Trusting each category's own lType: German Money 2000 seeds Zins untyped and types Versicherung as income under AUSGABEN.

## Watch out
- A watch pair that holds rows stays ticked in the review step (the money2001 fixture's has 3 investment rows); only an empty one starts unticked.

In the code: backend/src/import/mny/tables/watch-accounts.ts (recogniseUnflaggedWatchAccounts), backend/src/import/mny/map/map-reference.ts (incomeByRoot, ROOT_HANDLE_IS_INCOME), frontend/src/lib/import-mny.ts (defaultExcludedAccountHandles). Issue #2975.
