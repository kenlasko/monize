---
title: "Issue 2856: US savings bonds I and EE, finishing phase 5"
author: Node
date: 2026-12-07
branch: claude/issue-2856
cost: { minutes: 36, tokens: 271180 }
touches:
  - frontend/src/i18n/messages/de/bonds.json
  - frontend/src/i18n/messages/de/notifications.json
  - frontend/src/i18n/messages/de/securityDetail.json
  - frontend/src/i18n/messages/es/bonds.json
  - frontend/src/i18n/messages/es/notifications.json
  - frontend/src/i18n/messages/es/securityDetail.json
  - frontend/src/i18n/messages/fr/bonds.json
  - frontend/src/i18n/messages/fr/notifications.json
  - frontend/src/i18n/messages/fr/securityDetail.json
  - frontend/src/i18n/messages/hi/bonds.json
---

## Decided
- A WHOLE_MONTHS_COMPOUND value in the first month (m = 0) of a period whose rate is unknown is the period's start value (only earlier rates decide it); the rate stays null in the schedule and in `missing`. Goldens S12/S13 depend on it (spec section 7).
- GET /bonds/offer projects one reference amount (25.00 I, 12.50 EE) on the REFERENCE_AMOUNT basis, named in `referenceAmount`; history coverage counts every month a sale window spans.
- Client: `readsInflation` / `fixedPartEveryPeriod` / `penaltyText` in `bond-labels.ts` are the one place that names a composite's parts and each penalty.

## Tried and ruled out
- Widening guard allowlists: the number-locale guard fired on a regex `\d{2}%` (reads as `}%`), fixed by writing `\d\d%`; the duplicate-function guard fired on copied `objectOf`/`text`, fixed by `adapters/us/json-fields.ts`.

## Watch out
- A per-day series over a savings bond must not recompute the period chain or the root per day: `engine/monthly-compound.ts` memoizes per terms in a trie keyed by the lot's rate objects (identity, bounded); a new per-day path should reuse it. `bond-engine-monthly-performance.spec.ts` holds the budget.
- The Series I inflation feed reads a chain of issue months 29 years apart (1998-09, 2027-09, ...); one issue month's rows stop at its maturity.
- `tsc` and `npm run typecheck` OOM at the default heap here; run with NODE_OPTIONS=--max-old-space-size=4096.
- Backend `test:changed` takes no args; Yahoo specs fail outside TZ=UTC (pre-existing, not a regression).
- `en-GB`/`en-US` message dirs are partial overrides: skip them when adding keys to every locale.
- Unverified: scenario presets (annual %) applied to the semiannual US_I_BOND_INFLATION benchmark.
