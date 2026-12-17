# Portfolio charts: one value change, one window

Status: **built except task 4.** Tasks 1 to 3 shipped in 33742a323, 1c0013eda
and 1ed125bc1 (2026-09-28), and INV-PORTCHART-001 is `enforced`. The
definitions and the maintainer's decisions (the charts' "Value Change" is the
securities-only `investedValueChange`; a long-range chart opens on the previous
close its figures are measured from) live in
`docs/specs/portfolio-period-result.md` sections 10.2 and 10.9, and the series
rule in `docs/time-series-contract.md` section 2.7. The task list is
`docs/future-plans/portfolio-chart-boundaries-tasks.md`.

## What is left: remove the monthly investment series (task 4, proposed)

Since the report, the Investments chart and the dashboard widget moved to the
month-end sampled daily series (`GET /net-worth/investments-daily?sampling=monthEnd`
and the `monthEnd` breakdown granularity), nothing that draws a portfolio chart
calls the monthly series. Task 4 removes it:

- the `GET /net-worth/investments-monthly` route
  (`backend/src/net-worth/net-worth.controller.ts`);
- `getMonthlyInvestments`, `foldMonthlyInvestments`,
  `computeFirstActiveMonthCostBasis` and `loadMonthlyCashBalances`
  (`backend/src/net-worth/net-worth.service.ts`);
- the `monthly` breakdown granularity;
- the client's `netWorthApi.getInvestmentsMonthly`
  (`frontend/src/lib/net-worth.ts`);
- their tests.

The docs that name them are repointed in the same change:
`docs/backend/securities-and-providers.md`,
`docs/specs/portfolio-period-result.md` section 10.2's carried-basis wording,
the INV-PORTCHART-001 and neighbouring entries in `docs/system-invariants.md`,
and `docs/frontend/financial-figures.md`.

It removes an API route, so it needs its own agreement before it is built.
