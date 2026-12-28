---
title: "The Money import's holdings check says not verified when Money keeps no tax lots and a skipped row moved shares"
author: Node
date: 2026-12-28
branch: claude/issue-3349
cost: { minutes: 32, tokens: 267227 }
id: l-57c37f78
scope: repo
status: active
replaces: l-1f9846e2
src: agent
touches:
  - backend/src/import/mny/map/map-investments.spec.ts
  - backend/src/import/mny/map/map-investments.ts
  - backend/test/integration/mny-import.integration.spec.ts
  - docs/ms-money-data-model.md
  - frontend/src/i18n/messages/de/import.json
  - frontend/src/i18n/messages/es/import.json
  - frontend/src/i18n/messages/fr/import.json
  - frontend/src/i18n/messages/hi/import.json
  - frontend/src/i18n/messages/id/import.json
  - frontend/src/i18n/messages/it/import.json
---

## Decided
Ken chose this on issue #3349. A security without tax lots is compared with the import's own replay, which vouches for itself only while every row was read. When a skipped row moved shares, the holding has no reading: its count from the file is unknown, it does not match, and the report says Not verified.
An uncovered short is a lot with a sale and no purchase, so it counts below zero. All three sample files with shorts store them that way, and covering one fills the purchase in.

## Tried and ruled out
Working out the missing shares from the skipped row: an unknown activity code does not say whether shares came in or went out.
Counting only lots with no sale: every open short read as zero and a correct import was reported as a mismatch.

## Watch out
A closed lot in a hand-built test must name both its purchase and its sale, or it reads as a short.
A Money 99 purchase by amount has no quantity, so looking for one is not enough to tell whether a skipped row moved shares.
The regression sample skips no rows, so the not-verified state only shows there when an activity code is mocked as unknown.

In the code: crossCheckHoldings and openLotQuantity in backend/src/import/mny/map/check-holdings.ts; positionsMissingShares in backend/src/import/mny/map/map-investments.ts; warning code holdingsNotVerified.
