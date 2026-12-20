---
title: "Money Plus numbers employee option grant, vest and expire as act 17, 18 and 20, and traded option trades from 36"
author: Ken
date: 2026-12-20
cost: { minutes: 16, tokens: 202415 }
id: l-3a34d057
scope: repo
status: active
src: agent
touches:
  - docs/specs/stock-options.md
  - docs/future-plans/stock-options.md
  - docs/future-plans/stock-options-tasks.md
  - backend/src/import/mny/model/mny-actions.ts
  - backend/src/import/mny/model/mny-money2000.ts
---

## Decided
- Measured on the maintainer's own Money Plus file (2026-12-20, issue #3166): act 17 = Grant (TRN_INV.qty = options granted, TRN_INV.dPrice = strike), 18 = Vest (qty), 20 = Expire (qty = the vested count, dated grant + 10 years, so future-dated). 19 is presumed Exercise; no file has one yet. These are the "17, 18 and 20 with no lot and no name" that mny-actions.ts used to skip.
- An employee option security is SEC.sct 8, linked to the company stock by SEC.hsecLink, with no symbol. The strike lives on the Grant row, not on SEC.dPriceStrike (null on every grant). No TRN_XFER row and no LOT row on any option event. The options sat in an ordinary investment account (at 5) with its own cash sleeve, so no new account type is needed.
- Money rounds each vest tranche down: a grant of 50 vests 48, and its Expire row expires the 48.
- Traded options (#3166 reporter's preview): 36 Buy to Open (amt positive, like BUY), 37 Sell to Close (amt negative, like SELL), 42 Expire (amt 0). 38 to 41 unmeasured.
- SEC.sct 7 in Money Plus is an index/ETF watch type, not an option, unlike Money 2000 where sct 7 is the employee option.

## Watch out
- Do not map 38 to 41 by their order in Money's activity dropdown: 36 to 42 is seven codes for six listed activities.

In the code: backend/src/import/mny/model/mny-actions.ts, backend/src/import/mny/model/mny-money2000.ts, docs/specs/stock-options.md, docs/future-plans/stock-options.md.
