---
title: Fees/Taxes column on the investment register and transaction history report (issue 2719)
author: Node
date: 2026-12-03
branch: claude/issue-2719
cost: { minutes: 10, tokens: 181538 }
touches:
  - frontend/src/i18n/messages/de/investments.json
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/es/investments.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/fr/investments.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/hi/investments.json
  - frontend/src/i18n/messages/hi/reports.json
  - frontend/src/i18n/messages/id/investments.json
  - frontend/src/i18n/messages/id/reports.json
---

## Decided
- The column shows `commission` (the sum of the charge lines, INV-CHARGE-001) in `rowCommissionCurrency(tx)`; zero or null is a dash, an unknown currency is `UnknownAmount reason="unknownCurrency"`. Renderer: `InvestmentChargesValue` in InvestmentTransactionListParts.tsx.
- Register column id `charges` is hideable: added to HIDEABLE_COLUMNS (frontend/src/lib/hidden-columns.ts) AND backend/src/users/hidden-table-columns.ts (a contract spec pins them equal), plus labels in DefaultColumnsField and the list's chooser. colCount went 8 -> 9.
- The phone card and Pebble row got no figure: they already carry the Fee/Tax pills.
- History report: new sort field `charges` in the `columns` record (drives both header rows, phone captions and export). The export's existing commission column now reuses `columns.charges.csvValue`; the keys colCommission / colCommissionCurrency kept, values retranslated to "Fees/Taxes".
- Phone grid of the report: the charges cell is c2/r5 (a fifth line under the date).

## Tried and ruled out
- A new report key for the label: it would have left colCommission orphaned and the export saying "Commission" beside an on-screen "Fees/Taxes".

## Watch out
- Many tests pin column counts/labels: InvestmentTransactionList.test/mobileWrapped/uiStyles, DefaultColumnsField.test (checkbox count), hidden-columns.test, report mobileWrapped (COL map, EXPECTED_LABELS, export labels, row-start ceiling) and report test headerCount.
- frontend test:changed takes ~33 min here; its only failure is next-body-streams (sandbox, no patch-package).
