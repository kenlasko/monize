---
title: "Series I bond scenarios use half-year presets, and why total interest differs from maturity value minus price"
author: Node
date: 2026-12-23
branch: claude/issue-3260
cost: { minutes: 7, tokens: 114816 }
id: l-4b55a25d
scope: repo
status: active
src: agent
touches:
  - docs/specs/polish-retail-bonds.md
  - docs/specs/us-savings-bonds.md
  - frontend/src/components/securities/detail/SecurityBondCard.test.tsx
  - frontend/src/components/securities/detail/SecurityBondCard.tsx
  - frontend/src/components/securities/detail/SecurityBondScenarioPanel.test.ts
  - frontend/src/components/securities/detail/SecurityBondScenarioPanel.tsx
  - frontend/src/components/securities/detail/bond-labels.test.ts
  - frontend/src/components/securities/detail/bond-labels.ts
---

## Decided
- Series I scenario presets are 0, 1.25, 2.5 and 4 percent, half of the annual presets, because Treasury's inflation rate is for six months and the composite rate counts it twice. Chosen by the rate rule's type, not the benchmark's id, so another bond with the same formula gets them too.
- Whether to reconcile total interest with the maturity value was still an open question to the maintainer when this was written (issue 3260).

In the code: `readsSemiannualRate` in `bond-labels.ts`, `BOND_SEMIANNUAL_SCENARIO_PRESETS` in `SecurityBondScenarioPanel.tsx`.

## Tried and ruled out
- Changing the interest total in passing: the Polish bond spec (section 13.3) accepts the gap as "disclosed, not reconciled", so changing it needs the maintainer's agreement.

## Watch out
- The gap on savings bonds is not just cents. The bond's value is rounded every six months per 25 USD, while each period's interest is the unrounded accrual, so the gap grows with the holding: at 5 percent semiannual, 2.34 USD on a 1,000 USD I202105 bond and 23.44 USD on 10,000 USD.
- In the code: `attributeInterest` in `engine/attribution.ts` (interest) against `engine/monthly-compound.ts` (value).
