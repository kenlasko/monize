---
title: Pebble Asset Allocation uses the dashboard callout donut; only the by-security tail folds
author: Node
date: 2026-11-30
branch: claude/issue-2612
cost: { minutes: 12, tokens: 159097 }
touches:
  - frontend/src/components/dashboard/DonutCalloutChart.test.tsx
  - frontend/src/components/dashboard/DonutCalloutChart.tsx
  - frontend/src/components/investments/AssetAllocationChart.pebble.test.tsx
  - frontend/src/components/investments/AssetAllocationChart.tsx
  - frontend/src/components/investments/allocation-callout-slices.test.ts
  - frontend/src/components/investments/allocation-callout-slices.ts
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/search-index.json
  - frontend/src/i18n/messages/de/investments.json
---

## Decided
- On Pebble, `AssetAllocationChart` renders `DonutCalloutChart` (components/dashboard) with `view="callouts"`; the card becomes a flex column so the donut fills the row. Other styles keep the pie + `ChartLegend`.
- The by-security view folds slices past the ten largest into one "Other (N)" slice (`foldAllocationSlices`, components/investments/allocation-callout-slices.ts) so each slice keeps a callout box.
- The Pebble value chart override (`.ui-value-chart`, max(26rem, 46vh)) was removed at the issue's request (#2612); both styles draw it at h-80.

## Tried and ruled out
- Folding the tail of the by-tag / by-key views: the server counts a holding under EVERY tag it carries (overlapping exposure, percentages can sum past 100), so a summed "Other" is money nobody holds. Those views pass every slice; the donut falls back to its legend when the boxes do not fit.

## Watch out
- By-tag allocation order is Cash first, tags by value, Untagged last (not largest-first), so any "top N" pick must sort by value, not slice the array.
- `DonutCalloutChart` measures its area with ResizeObserver; jsdom has none, so component tests mock it or assert the legend fallback.
