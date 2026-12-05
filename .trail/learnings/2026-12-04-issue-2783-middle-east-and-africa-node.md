---
title: "Issue 2783 Middle East and Africa batch: child specs not available"
author: Node
date: 2026-12-04
branch: claude/issue-2783
cost: { minutes: 1, tokens: 29220 }
touches:
  - backend/src/securities/exchange-table.ts
---

## Decided
- Stopped with a question: the batch issue only links children #2751, #2772-#2775; their specs (suffix, currency, benchmark symbol) live on GitHub and are not in the repo or prompt.
- Table state at start: backend/src/securities/exchange-table.ts has only JSE for this region; benchmarks go under the AFRICA_MIDDLE_EAST region.

## Tried and ruled out
- Guessing the five exchanges (TASE, Saudi, Egypt, Qatar, Kuwait): wrong suffix or index symbol would ship broken pricing and cannot be checked offline.

## Watch out
- Ask for the child issue bodies in the first message; the repo grep for 2751/2772 finds nothing useful.
