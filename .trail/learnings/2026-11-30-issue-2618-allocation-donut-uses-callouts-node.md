---
title: "Issue #2618: allocation donut uses callouts on every UI style"
author: Node
date: 2026-11-30
branch: claude/issue-2618
cost: { minutes: 6, tokens: 82587 }
touches:
  - frontend/src/components/investments/AssetAllocationChart.pebble.test.tsx
  - frontend/src/components/investments/AssetAllocationChart.test.tsx
  - frontend/src/components/investments/AssetAllocationChart.tsx
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/search-index.json
---

## Decided
AssetAllocationChart.tsx no longer branches on useUiStyle; DonutCalloutChart (callouts) is the only view and the card is always a flex column with lg:min-h-[420px] (Pebble's sizing, as the issue asked to keep). Website docs (investments.md, .html, search-index.json) updated; run `npm run docs:build` in frontend/ after editing any website md.

## Tried and ruled out
Keeping the style check and only switching the default: pointless, the pie/legend branch became dead code. The main AssetAllocationChart.test.tsx needed the same DonutCalloutChart stub the Pebble spec uses, since jsdom has no ResizeObserver and the real component never leaves its pre-measure state.

## Watch out
frontend/node_modules is empty at session start; `npm ci` first. The allocation docs screenshot (images/investments-asset-allocation.png) was not retaken; it needs the e2e docs-screenshots stack.
