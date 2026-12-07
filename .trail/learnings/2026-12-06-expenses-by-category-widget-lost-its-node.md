---
title: "Expenses by Category widget lost its donut when one category netted to a refund (#2844)"
author: Node
date: 2026-12-06
branch: claude/issue-2844
cost: { minutes: 7, tokens: 83032 }
touches:
  - frontend/src/components/dashboard/ExpensesPieChart.test.tsx
  - frontend/src/components/dashboard/ExpensesPieChart.tsx
  - frontend/src/i18n/messages/de/dashboard.json
  - frontend/src/i18n/messages/en/dashboard.json
  - frontend/src/i18n/messages/es/dashboard.json
  - frontend/src/i18n/messages/fr/dashboard.json
  - frontend/src/i18n/messages/hi/dashboard.json
  - frontend/src/i18n/messages/id/dashboard.json
  - frontend/src/i18n/messages/it/dashboard.json
  - frontend/src/i18n/messages/ja/dashboard.json
---

## Decided
- Root cause: since 777dd42ce the Spending by Category report omits every `percentage` once any category nets negative (or an FX gap exists); the widget treated "no shares" as "legend only", so one net-refund category removed the donut in both views.
- Fix in ExpensesPieChart.tsx: slices = categories with value >= 0 (weighted by server share when present, else by amount); negative categories listed under "Net refunds" below the donut, never folded into Other; legend-only fallback kept only when knownSpending <= 0.
- New key dashboard.expensesPieChart.netRefunds in all locales; website/docs/dashboard.md updated and regenerated with `npm run docs:build` in frontend/.

## Tried and ruled out
- A rendering bug in DonutCalloutChart (sliceWeight as a function dataKey) -- not the cause; the !showPie branch was.

## Watch out
- The full Spending by Category report (SpendingByCategoryReport.tsx) still hides its pie when shares are withheld (`displayedView` falls back to table) -- same pattern, not changed here.
- Worktree had no frontend node_modules; `npm ci` first. `npm run type-check` OOMs at default heap; use NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit.
- test:changed takes no args and ran ~28 min here.
