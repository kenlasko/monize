---
title: "Series I bond scenarios use half-year presets, and a savings bond's interest is the rise in its rounded value"
author: Node
date: 2026-12-23
branch: claude/issue-3260
cost: { minutes: 19, tokens: 95570 }
id: l-8f10ccd4
scope: repo
status: active
replaces: l-4b55a25d
src: agent
touches:
  - backend/src/bonds/bond-scenarios.spec.ts
  - backend/src/bonds/bond-scenarios.ts
  - frontend/src/lib/bond-interest-series.test.ts
  - frontend/src/lib/bond-interest-series.ts
  - docs/specs/us-savings-bonds.md
  - frontend/src/components/securities/detail/SecurityBondInterestChart.tsx
  - backend/src/bonds/engine/attribution.ts
  - backend/src/bonds/engine/bond-engine-monthly.spec.ts
  - backend/src/bonds/adapters/us/golden-savings.spec.ts
  - docs/specs/polish-retail-bonds.md
---

## Decided
- Series I scenario presets are 0, 1.25, 2.5 and 4 percent, half of the annual presets, because Treasury's inflation rate is for six months and the composite rate counts it twice. Chosen by the rate rule's type, not the benchmark's id. Ken agreed on issue 3260.
- For US savings bonds a period's interest is what the rounded value rises by, so total interest equals maturity value less price. Polish bonds keep "disclosed, not reconciled". Ken agreed on issue 3260.
- The fixed part is its share of the rate and inflation is the rest of the lot's rounded interest, so the table and the chart add up to the cent.

In the code: `readsSemiannualRate`, `BOND_SEMIANNUAL_SCENARIO_PRESETS`, `attributeInterest`, `scenarioOf`, `buildBondInterestSeries`.

## Tried and ruled out
- Keeping the fixed part at its unrounded amount and giving inflation the rest: rounding then piled up as inflation interest (28.69 USD on a 10,000 USD bond at 0 percent inflation).
- Rounding every period in the chart before adding: about 4 percent of odd-sized lots ended a cent away from the table.

## Watch out
- The scenario table and the chart apply the remainder rule separately, one per layer. Change both together.
- In the monthly test fixture the rate is known through April 2027, so a January 2025 lot has five known periods, not four.
