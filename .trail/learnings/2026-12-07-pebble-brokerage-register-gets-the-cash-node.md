---
title: "Pebble brokerage register gets the cash register's selected-row sidebar (#2903)"
author: Node
date: 2026-12-07
branch: claude/issue-2903
cost: { minutes: 15, tokens: 209020 }
touches:
  - frontend/src/i18n/messages/de/investments.json
  - frontend/src/i18n/messages/es/investments.json
  - frontend/src/i18n/messages/fr/investments.json
  - frontend/src/i18n/messages/hi/investments.json
  - frontend/src/i18n/messages/id/investments.json
  - frontend/src/i18n/messages/it/investments.json
  - frontend/src/i18n/messages/ja/investments.json
  - frontend/src/i18n/messages/ko/investments.json
  - frontend/src/i18n/messages/nl/investments.json
  - frontend/src/i18n/messages/pl/investments.json
---

## Decided
- One sidebar frame for both Pebble registers: `PebbleInspectorFrame.tsx` (transactions/variants) holds the sticky aside (`PebbleInspectorAside`), `PebbleInspectorRow`, the two pill class constants and `usePebbleFirstBlockOffset`. `PebbleRegister` (cash) and `InvestmentPebbleInspector` (brokerage) both draw from it; each keeps what it says about its own row.
- Brokerage, from `lg` only (`useIsLgUp() && uiStyle === 'pebble'`, decided in `InvestmentTransactionList`): a click (through `useLongPress` onClick) or Enter selects the row, the first row by default; the row is inked like the cash row; the row's RowActions give way to the sidebar's Edit/Duplicate/Delete. Below `lg` a click still edits. Delete in the sidebar only when `onDelete` is passed (`canDelete`).
- The sidebar's figures go through the register's own renderers (InvestmentShares/Price/Total/ChargesValue) in the row's own currency; `investmentRowTotal` (ListParts) is the one redemption-with-accrued-interest total the cell and the headline share.
- The row's Account column moved to `xl`: the sidebar shows the account between `lg` and `xl`.

## Tried and ruled out
- Leaving the brokerage card as `CARD_CLASS overflow-hidden`: `hidden` makes it a scroll container and captures the sidebar's `sticky`. It needs `ui-register-card` (Pebble sets `overflow: clip` on it in ui-styles-register.css), the same as the Transactions page card.

## Watch out
- `InvestmentRegisterPanel.tsx` (investment account detail page) wraps its CASH register in `CARD_CLASS overflow-hidden` without `ui-register-card`, so the cash Pebble sidebar there does not float. Reported in #2903's PR, not fixed.
- A new surface rendering `tx.description` must be listed in `src/test/linkified-description.guard.test.ts` (LINKIFIED or PLAIN).
- `InvestmentTransactionList.uiStyles.test.tsx` mocks `useIsLgUp` through a hoisted `lgUp` toggle; the older Pebble tests there run with it off (no sidebar, click edits).
