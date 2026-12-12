---
title: "Tax reporting tour ships on the 1.23 line, owner-only, with the account steps gated on having an account"
author: Ken
date: 2026-12-12
branch: feat/tax-reporting-tour
cost: { minutes: 17, tokens: 53274 }
id: l-ad80d28b
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/tours.json
  - frontend/src/i18n/messages/es/tours.json
  - frontend/src/i18n/messages/fr/tours.json
  - frontend/src/i18n/messages/hi/tours.json
  - frontend/src/i18n/messages/id/tours.json
  - frontend/src/i18n/messages/it/tours.json
  - frontend/src/i18n/messages/ja/tours.json
  - frontend/src/i18n/messages/ko/tours.json
  - frontend/src/i18n/messages/nl/tours.json
  - frontend/src/i18n/messages/pl/tours.json
---

## Decided
- The tax reporting tour is versioned '1.23': the category-tax-groups work and the tax-advantaged flag merged after the v1.22.0 tag. What's New offers it only once package.json says 1.23.x; until then it is reachable from Settings > Guided Tours.
- Owner-only (requiresData: 'ownerView'): a delegate's Settings has no preferences and cannot edit categories, forms or accounts.
- The reader opens both forms themselves: the category step advances when the Tax section appears (New Category or Edit both work), the account step is a bottom-left anchorless coach mark that waits for the tax-advantaged switch, which only money-holding account types draw. Those three account steps carry requires: 'transactionEntry'.
- The Tax Summary body is described by an anchorless coach mark: it is a skeleton, an empty state or the sections, so no single anchor exists in every state. The toolbar card is anchored instead.

## Watch out
- The translated pl category buttons lack diacritics and the ja/zh-TW Update Account labels use the bookkeeping sense of "account"; the tour copies those catalog strings verbatim. Not fixed here.

In the code: frontend/src/lib/tours/definitions/release-1.23.0.ts, anchors taxesTaxForms..taxSummaryToolbar in frontend/src/lib/tours/anchors.ts.
