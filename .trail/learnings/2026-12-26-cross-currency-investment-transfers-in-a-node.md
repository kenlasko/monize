---
title: "Cross-currency investment transfers in a QIF file are matched by who stated which amount, never by equal amounts"
author: Node
date: 2026-12-26
branch: claude/issue-3302
cost: { minutes: 81, tokens: 664515 }
id: l-0df4fc66
scope: repo
status: active
src: agent
touches:
  - backend/src/import/investment-transfer-match.spec.ts
  - backend/src/import/investment-transfer-match.ts
  - backend/test/integration/import-qif-investment-transfer.integration.spec.ts
  - docs/backend/transactions-and-money.md
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/en/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
---

## Decided
- The two sides of a cash transfer between a CAD and a USD investment account state different figures (100 and 73), and a market-rate estimate equals neither, so counting equal amounts can never find the duplicate. Each row asks where its other side is: already recorded, estimated in this account, stated in the same file, or nowhere yet.
- The plan is worked out again for every row from the ledger and the whole side of the day, not kept in a counter. A row that fails rolls back alone, and row order cannot change the answer.
- Ken approved (issue 3302, "Go with the recommendations"): different transfers of one day pair only where the day's rate leaves one choice within 10%; a row still in doubt is refused and named; with no rate and one side known the row is refused, because the old advice to import again after adding a rate recorded the withdrawal twice.
- An estimate is written uncleared. When it copied the first file's reconciled mark, the strict reconciled lock could not tell it from a row a person had reconciled.
- The confirmation is one shared function for bank files and investment files, because a bank to investment transfer is estimated by one importer and confirmed by the other.
- Quicken can write both sides of an investment cash transfer as XOut: the paying side positive, the receiving side negative. So on an XOut or Withdrw(X) that names the other account the sign is relative to the action, and a negative one is money arriving. It is settled before any pairing, in one currency too.
- An XOut that names no account always leaves. The CSV importer writes a withdrawal as an xout that is already negative, so flipping every negative one would turn withdrawals into deposits.
- Several transfers of one day are paired when every way to pair them writes the same ledger, judged per group of amounts that fit one another.

## Tried and ruled out
- Putting the inserts in a new helper file: the rule-application-sites guard lists the files that may insert transactions, and the investment processor is already one. The helper answers the two legs and the processor writes them.
- Asking for a rate when one file states both sides: not needed, and it made an import fail for a rate nobody uses.
- Treating a transfer whose amount is near a confirmed one as new: that is how a confirmed estimate was recorded twice by the other account's own file.
- Trusting the old test that read XOut -500 as a withdrawal: it was written two days before the first real Quicken file was seen, and nothing real backs it.
- Judging "one side holds a single amount" over the whole day: with receipts of 73, 74 and 146 against estimates of 75, 75 and 150, the answer then depended on which row was written first.

## Watch out
- Under the strict lock, a file is refused when confirming would change the rate on the other, reconciled leg. That happens when the receiving account's file is imported first.
- A lone estimate is confirmed by a lone row however far apart the amounts are, as bank files always did.
- A multi-account file naming "Example USD" with no block for it does not find an existing "Example USD - Cash" and imports a plain withdrawal. Left for its own issue.

In the code: backend/src/import/investment-transfer-match.ts (planTransfer), backend/src/import/import-cross-currency-transfer.ts (settleCrossCurrencyTransfer), backend/src/import/import-provisional-leg.ts (confirmProvisionalLeg), backend/test/integration/import-qif-investment-transfer.integration.spec.ts.
- A lookup that holds no lock is only a hint. Read both legs again after locking them, or an import that waited overwrites the amount a person confirmed meanwhile.
- The bank importer still writes a second transfer when the person confirmed an estimate at another amount than the bank file states. Only the investment importer refuses it.

In the code: backend/src/import/qif-cash-transfer-action.ts (qifCashTransferAmount), backend/src/import/investment-transfer-match.ts (pairSides), backend/src/import/import-provisional-leg.ts (lockedEstimate), backend/src/import/import-regular-processor.service.ts (matchPendingTransfer).
