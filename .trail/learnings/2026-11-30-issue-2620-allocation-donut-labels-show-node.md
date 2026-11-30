---
title: "Issue #2620: allocation donut labels show value and share"
author: Node
date: 2026-11-30
branch: claude/issue-2620
cost: { minutes: 7, tokens: 53457 }
touches:
  - frontend/src/components/dashboard/DonutCalloutChart.tsx
  - frontend/src/components/investments/AssetAllocationChart.pebble.test.tsx
  - frontend/src/components/investments/AssetAllocationChart.test.tsx
  - frontend/src/components/investments/AssetAllocationChart.tsx
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/search-index.json
---

## Decided
DonutCalloutChart.formatValue now takes (value, slice); AssetAllocationChart formats "$amount (pct%)" on the box's existing second line (no third line). The foreign single-account view uses (share/100)*foreignTotal, same as the tooltip. The legend fallback gets the same text. Website investments.md line 88 updated; `npm run docs:build` in frontend/ regenerates the .html and search-index.json.

## Tried and ruled out
getByText('$30000 (60.0%)') in the Pebble spec matches both the callout span and the tooltip p (the stub renders every tooltip), so it throws on multiple matches. Use `{ selector: 'li > span' }` to pin the callout.

## Watch out
Both AssetAllocationChart specs stub DonutCalloutChart and must pass the slice through to formatValue, or the amount is undefined. frontend/node_modules is empty at session start; run `npm ci` first.
