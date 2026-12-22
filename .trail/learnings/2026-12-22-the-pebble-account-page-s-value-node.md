---
title: "The Pebble account page's value chart fills the whole headline block with the figures laid over it"
author: Node
date: 2026-12-22
branch: claude/issue-3238
cost: { minutes: 16, tokens: 134651 }
id: l-14ccd124
scope: repo
status: active
src: agent
---

## Decided
- Issue #3238: the chart from #3227 sat in a column beside the figures and used half the block. It now fills the block and the figures lie over it.
- It stays the readable chart (tooltip, dates, high/low bubbles), so the figures let the pointer through except on their own buttons, and the tooltip is lifted above them.

In the code: `PortfolioHeadlinePebble`, `pointer-events-none` with `[&_button]:pointer-events-auto`, `[&_.recharts-tooltip-wrapper]:z-10`, `pb-28` under the figures.

## Tried and ruled out
- Insetting the chart by nothing at the sides: the first and last date labels clip on the block's rounded corners.
- Centring the error and unknown-value messages: on a phone they land under the headline, so they stand at the foot of the block.

## Watch out
- An account whose peak is early puts the high bubble under the figures on a phone. The overlay makes that unavoidable without moving the bubble.
- To preview without the stack: a throwaway page under /login (a public path) in `next dev`, with Playwright mocking the API. Next dev writes frontend/AGENTS.md; delete it. Under rootless Docker, host-network ports are reachable only from other host-network containers.
