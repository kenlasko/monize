---
title: "Pre-euro currencies: Frankfurter's list is read with scope=all, and the euro's eleven founding currencies get a fixed-rate provider ahead of it"
author: Ken
date: 2026-12-10
branch: fix/fx-pre-euro-rates
id: l-ef69b8a3
scope: repo
status: active
replaces: l-fbc75dad
src: agent
touches:
  - backend/src/currencies/currencies.module.ts
  - backend/src/currencies/providers/euro-fixed-fx.provider.spec.ts
  - backend/src/currencies/providers/euro-fixed-fx.provider.ts
  - backend/src/currencies/providers/frankfurter-v2-fx.provider.spec.ts
  - backend/src/currencies/providers/frankfurter-v2-fx.provider.ts
  - backend/src/currencies/providers/fx-provider-source.guard.spec.ts
  - backend/src/currencies/providers/fx-provider.interface.ts
  - backend/src/currencies/providers/weekday.util.ts
  - docs/backend/securities-and-providers.md
  - docs/specs/euro-legacy-fixed-rates.md
---

## Decided
- Frankfurter v2's `/currencies` hides retired codes (ATS, DEM, FRF, ...) unless asked with `?scope=all`. Without them, `carries` said no, the chain fell through to Yahoo (which carries everything), Yahoo 404'd, and the window was recorded as empty. The adapter now reads `scope=all` (219 fiat codes on 2026-12-10), and the fallback list matches.
- A new first fiat provider, `euro_fixed`, answers EUR against the eleven 1999 founding currencies at the Council Regulation 2866/98 rates, on every weekday at any date. Frankfurter cannot supply this: before 1999 it has nothing for ATS/EUR, and from 1999 to 2002 it has a floating blend (13.7865) instead of 13.7603.
- Observations are always euro-based (EUR->ATS 13.7603) so the legislated figure is stored unrounded. `canonicalRateRow` orients it.

## Tried and ruled out
- Fixed rates for the later joiners (GRD, HRK, BGN, ...): they had market rates against EUR before joining. The chain takes a whole window from the first provider with any points and cannot split it at the joining date, so a fixed answer would overwrite or hide that history. Left as open question 1 in the spec.
- `claims` on the fixed provider: claiming ATS would keep ATS/USD from reaching Frankfurter's real history.
- Putting the rates inside the Frankfurter adapter: the rows would be labelled as central-bank data, and the coverage fingerprint would not change, so stale empty ATS/EUR windows would stay trusted.

## Watch out
- Adding a provider changes the coverage fingerprint, so every exchange_rate_coverage row is re-established once. The upgrade sweep does not re-run, so a ledger whose import already failed needs Fill gaps (or a re-import).
- Two founding currencies against each other (ATS/DEM) are carried but answered with [], so they deliberately go on to Frankfurter's market rates.

In the code: backend/src/currencies/providers/euro-fixed-fx.provider.ts, frankfurter-v2-fx.provider.ts (loadCurrencyList, FRANKFURTER_V2_FALLBACK_CURRENCIES), weekday.util.ts, FX_PROVIDER_NAMES; docs/specs/euro-legacy-fixed-rates.md.
