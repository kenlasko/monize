---
title: "Every Microsoft Money investment activity maps to its own Monize action, and an other expense is charge lines"
author: Ken
date: 2026-12-11
branch: fix/mny-money2000-de-investments
cost: { minutes: 184, tokens: 1705507 }
id: l-dea71a34
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/map/map-securities.spec.ts
  - backend/src/import/mny/map/map-securities.ts
  - backend/src/import/mny/mny-inspect.ts
  - backend/src/import/mny/mny-parser.service.spec.ts
  - backend/src/import/mny/mny-parser.service.ts
  - backend/src/import/mny/model/mny-actions.ts
  - backend/src/import/mny/model/mny-money2000.ts
  - backend/src/import/mny/__fixtures__/README.md
  - backend/src/import/mny/__fixtures__/mny-fixtures.ts
  - backend/src/import/mny/__fixtures__/mny-row-builders.ts
---

## Decided
- The maintainer asked for a 1:1 match of Money's investment activities (issue #2975). Ten actions were added: SHORT_SELL, BUY_TO_COVER, CAPITAL_GAIN_MEDIUM, REINVEST_CAPITAL_GAIN_MEDIUM, MISC_INCOME, MISC_EXPENSE and OPTION_GRANT/VEST/EXERCISE/EXPIRE.
- A short is a real negative position. SHORT_SELL holds its proceeds as a credit (a negative cost basis), and BUY_TO_COVER realizes credit relieved minus cover cost on the cover date. Option events are record-only: no cash, no shares, total 0.
- Money 2000/2001 number `act` like Money 99 (0 buy, 1 sell), not like Money Plus. Money 99 reads through the Money 2000 table, overridden by the codes measured on Money 99 itself; Money 99's act 14 stays CAPITAL_GAIN.
Short positions (SHORT_SELL / BUY_TO_COVER, issue #2975) are folded the same way in all four places that compute a basis: the cost-basis replay, the holdings rebuild, the as-of position used by the split preview, and the investment report's own fold. A short sale holds its proceeds as a credit (negative basis); a purchase on a short covers first, realizes credit relieved minus the covering units' share of the cost, and only the units beyond the short join the long position. A position below zero only because history oversold it is NOT a short in any of them.

## Tried and ruled out
- MISC_EXPENSE with an income_category_id: the income-category triggers accept only Income-type categories, so an expense category is refused. It is one FEE charge line of the whole amount, total = commission, and it is in investment_action_takes_charges.
Teaching only the replay (`replayPositionBasis`) and the oversell check. Two later reviews found the holdings rebuild blending a cover's whole cost into the long remainder (short 10, cover 15 at 10 stored an average of 30, not 10) and the investment report reading a short sale as a realized sale, leaving realized gains unknown for good.

## Watch out
- The oversell check must refuse only a row that takes a position lower. A partial cover (-4 to -3) and a split of a short also leave it below zero and are legal.
- orderTransferOutBeforeIn used a comparator ranking every OUT leg first and every IN leg last within an instant. That order is not transitive, and it put a cover ahead of the IN leg that hands over a moved short's credit (gain came out null). It now refills only the leg slots, OUT legs then IN legs.
- The integration harness (applyRlsPolicies) re-ran every RETURNS TRIGGER migration after the in-order pass. Once a later migration redefines a function, that re-run restores the old definition; the trigger pass now skips files already applied.

In the code: backend/src/securities/position-basis-replay.ts (coverShort, shortByTransferOut), holdings.service.ts (mayGoShort), investment-replay.util.ts (orderTransferOutBeforeIn), backend/test/helpers/rls-setup.ts step 4, backend/src/import/mny/model/mny-money2000.ts, docs/specs/money-investment-activities.md.
- The oversell check's "moved short" test must use the replay's same-instant order (`orderTransferOutBeforeIn`) and the same short definition, or the check and the replay disagree about one transfer.
- `investment-replay.guard.spec.ts` looks only 25 lines past a SPLIT branch for the shared reducer; growing the branches after it in `computeHoldingsMap` trips it. Keep added logic in a helper, not the guard's window.

In the code: backend/src/securities/position-basis-replay.ts (coverShort), backend/src/securities/holdings.service.ts (opensShortPosition, costBeyondShort, mayGoShort), backend/src/investment-reports/investment-report-data.service.ts (coverShort), docs/specs/money-investment-activities.md section 5.
