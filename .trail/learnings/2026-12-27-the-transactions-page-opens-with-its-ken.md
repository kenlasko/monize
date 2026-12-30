---
title: "The transactions page opens with its filters folded but keeps the full chart, and one click still takes a Reconciled mark off"
author: Ken
date: 2026-12-27
branch: feat/dashboard-attention
cost: { minutes: 20, tokens: 127551 }
id: l-30bf54a2
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/dashboard.json
  - frontend/src/i18n/messages/es/dashboard.json
  - frontend/src/i18n/messages/fr/dashboard.json
  - frontend/src/i18n/messages/hi/dashboard.json
  - frontend/src/i18n/messages/id/dashboard.json
  - frontend/src/i18n/messages/it/dashboard.json
  - frontend/src/i18n/messages/ja/dashboard.json
  - frontend/src/i18n/messages/ko/dashboard.json
  - frontend/src/i18n/messages/nl/dashboard.json
  - frontend/src/i18n/messages/pl/dashboard.json
---

## Decided
Ken (2026-12-27) chose these after a design critique of the transactions page (23/40).
- With no filter set, the filter form should start folded. The chart stays at full size.
- One click on a Reconciled mark keeps moving it back to Pending without a question. People who want protection use the "Lock reconciled transactions" setting.
- Only what Ken explicitly agreed to is to be fixed. From this critique that is the folded filters and nothing else. The other findings are recorded, not approved, so do not start on them without asking.

In the code: finding F22 (part of F7 and F8) is the agreed one and F12 is the declined one, in `.impeccable/critique/2026-12-27T21-32-04Z__frontend-src-app-transactions-page-tsx.md` (git-ignored, on Ken's machine). The fold is `filtersExpanded` in `frontend/src/hooks/useTransactionFilters.ts`; the status click is `handleCycleStatus` in `TransactionList.tsx`.

## Tried and ruled out
Offered and not chosen: folding the chart to a strip as well, asking before a row leaves Reconciled, and an Undo button on the status message. Ken picked from options and gave no reasons.

## Watch out
- Folding the filters alone should put the first row at about 900 px at 1440x900, just under the first screen. That is an estimate from the one-account view, where the filters already start folded.
- Failed loads have to be simulated to see the page's worst problem: with the transactions request failing, switching accounts keeps the previous account's balance under the new account's name.
