---
title: "An import reuses a security the user already has only when the currency matches too; otherwise it keeps the file's one apart and says so"
author: Node
date: 2026-12-30
branch: claude/issue-3424
cost: { minutes: 31, tokens: 358531 }
id: l-12586ad4
scope: repo
status: active
replaces: l-88378dab
src: agent
touches:
  - backend/src/import/kmy/sync/kmy-sync-summary.spec.ts
  - backend/src/import/mny/writers/match-security.ts
  - backend/src/import/mny/writers/write-investments.spec.ts
  - backend/src/import/mny/writers/write-investments.ts
  - backend/src/import/kmy/sync/kmy-sync-session.ts
  - backend/src/import/mny/mny-import.service.spec.ts
  - backend/src/import/mny/mny-import.service.ts
  - backend/test/integration/kmy-import-investments.integration.spec.ts
  - backend/src/import/mny/README.md
  - docs/import-ms-money.md
---

## Decided
Issue #3424: an investment export showing USD for BRL trades was right about the security and wrong about the money, because the Money and KMyMoney imports matched securities by symbol alone and put the file's BRL figures on a USD security. Ken chose to create a separate security in the file's currency, with a warning, over converting the figures or only warning: the file's figures stay exact and no exchange rate has to be guessed.

In the code: `matchSecurity` in backend/src/import/mny/writers/match-security.ts, used by `writeSecurities` for both importers; warning `securityCurrencyConflict`.

## Tried and ruled out
- Changing the export's labels or converting its amounts: the labels are right whenever the security's currency is.
- Converting to the existing security's currency: the whole price history needs a rate for every date, and some have none.
- Matching a kept-apart security after the user renamed it or fixed the other one's currency: any looser match can merge two different holdings.

## Watch out
- The mappers give a file's own duplicate symbols the same `-2` suffix, so a security kept apart can sit under a symbol the file later uses for another one. Ids the file's other securities already are must never be matched again, on a KMyMoney sync too.
- The import report shows only a warning's subject when it has no transaction rows, so the names and currencies go there, not in the detail.
- A test that holds a security in another currency than the sample file no longer tests a match: the options sample is CAD.
- A QIF import still creates missing securities in the account's currency.
