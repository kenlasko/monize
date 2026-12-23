---
title: "Sankey chart margins follow the labels, because the widget is half width for some users and full width for others"
author: Node
date: 2026-12-23
branch: claude/issue-3252
cost: { minutes: 32, tokens: 210001 }
id: l-d70853b0
scope: repo
status: active
src: agent
touches:
  - docs/specs/sankey-cash-flow.md
  - frontend/src/components/dashboard/CashFlowSankeyWidget.test.tsx
  - frontend/src/components/dashboard/CashFlowSankeyWidget.tsx
  - frontend/src/components/reports/CashFlowSankeyDiagram.tsx
  - frontend/src/components/reports/CashFlowSankeyReport.test.tsx
  - frontend/src/components/reports/CashFlowSankeyReport.tsx
  - frontend/src/components/reports/sankey-label.test.ts
  - frontend/src/components/reports/sankey-label.ts
  - website/docs/dashboard.html
  - website/docs/dashboard.md
---

## Decided
- Issue #3252: amounts sit beside the names on the Cash Flow Sankey and the legend is gone. Each side's margin is what its own labels need, capped at a share of the measured chart width. The name is cut, never the amount; a label with no room for any of its name is left to the tooltip.

## Tried and ruled out
- One fixed margin per surface: at 112px a full-width widget cut names beside empty space, and a phone's flows folded over themselves.

## Watch out
- The app draws tabular digits but a canvas measures proportional ones, so "$2,111" measured narrower than it drew and was clipped at the card's edge. Measure digits as zeros and at the drawn weight.
- Building both e2e images at once can kill the Docker builder on the worker; build backend, then frontend.

In the code: frontend/src/components/reports/sankey-label.ts (`sankeyGutter`, `fitSankeyNodeLabel`, `measureTextWidth`), CashFlowSankeyDiagram.tsx.
