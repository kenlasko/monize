# Portfolio charts: one value change, one window -- Agent Task List

The task graph for `docs/future-plans/portfolio-chart-boundaries.md`. The
definitions and decisions are `docs/specs/portfolio-period-result.md` sections
10.2 and 10.9; the invariants INV-PORTRESULT-002 and INV-PORTCHART-001.

## Definition of done for every task

- Backend: `npm run lint && npx tsc --noEmit && npm run typecheck` and
  `npm run test:changed`.
- Frontend: `npm run lint && npm run type-check && npm run i18n:check`,
  `npm run test:changed` and `npm run build`.

## Tasks

1. **[done] Invested value change** (specified in 33742a323, built in
   1c0013eda, the client type in 1ed125bc1).
2. **[done] Sampled series** (1c0013eda).
3. **[done] Surfaces** (1ed125bc1).
4. **[proposed] Remove the monthly investment series.** Delete the
   `investments-monthly` route, `getMonthlyInvestments`,
   `foldMonthlyInvestments`, `computeFirstActiveMonthCostBasis`,
   `loadMonthlyCashBalances`, the `monthly` breakdown granularity and
   `netWorthApi.getInvestmentsMonthly`, with their tests, and repoint the docs
   that name them (`docs/backend/securities-and-providers.md`,
   `docs/specs/portfolio-period-result.md` section 10.2's carried-basis
   wording, `docs/system-invariants.md`, `docs/frontend/financial-figures.md`).
   Needs its own agreement: it removes an API route.
