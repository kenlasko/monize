---
title: "Frankfurter v2 hides retired currencies like ATS and DEM from its currency list unless asked with scope=all, so the chain sends them to Yahoo, which 404s"
author: Ken
date: 2026-12-10
branch: main
id: l-fbc75dad
scope: repo
status: active
src: agent
touches:
  - backend/src/currencies/providers/frankfurter-v2-fx.provider.ts
---

## Decided
Nothing changed yet (verified on 2026-12-10 for a user importing a German MS Money 2000 file with Austrian schilling history). The pre-euro failures are not a Yahoo problem. Frankfurter is never asked about the pair at all.

## Watch out
- The adapter's `carries` reads `/v2/currencies`. With no parameters that returns only the 161 active fiat currencies. `?scope=all` returns 258 entries, including 58 retired currencies (ATS, DEM, FRF, ITL, NLG, BEF, ESP, PTE, FIM, IEP, LUF, GRD, the later euro joiners, XEU, and others), each with an end_date. `/v2/currency/ATS` also answers. Because ATS is missing from the default list, `carries("ATS")` is false, so the chain skips Frankfurter. Yahoo's `carries` is always true, Yahoo 404s on ATSEUR=X and EURATS=X, that counts as "answered with nothing", and zero rates are stored.
- `/v2/rates` does serve the retired codes: ATS/USD has 6,990 rows from 1979-12-31 to 2002-02-28. Other pairs answer too, such as ATS/DEM in 1998.
- Including retired codes in `carries` still does not fix a legacy euro currency against EUR. Before 1999-01-04, Frankfurter returns `[]`. From 1999 to 2002 it returns floating blended rates (EUR/ATS 13.7865 on 1999-01-04) instead of the irrevocable fixed rate (13.7603). Pricing those pairs correctly needs the official fixed conversion rates, applied for any date.

In the code: backend/src/currencies/providers/frankfurter-v2-fx.provider.ts (currencyCodes reads "currencies" with no scope; FRANKFURTER_V2_FALLBACK_CURRENCIES has no retired codes), fx-provider-chain.ts dailySeries, exchange-rate.service.ts (about line 873, "No historical data available").
