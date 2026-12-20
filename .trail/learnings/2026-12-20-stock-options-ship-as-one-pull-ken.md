---
title: "Stock options ship as one pull request for every phase, not one per phase"
author: Ken
date: 2026-12-20
branch: feat/stock-options
cost: { minutes: 5, tokens: 61082 }
id: l-82eb3f7e
scope: repo
status: active
src: agent
touches:
  - docs/future-plans/stock-options-tasks.md
  - docs/future-plans/stock-options.md
  - docs/specs/stock-options.md
---

## Decided
- On 2026-12-20 Ken approved the stock options spec (issue #3166) with every section 14 choice as written, and asked for the whole feature in a single PR: the plan docs are the branch's first commit, not a [skip ci] commit to main, and each phase is a run of commits on the same branch.
- Because nothing merges between phases, the feature's migration stays editable: phase 1 adds only the four trade actions (refinements that classify through their base), and phases 2 and 3 add EXERCISE, ASSIGNMENT and EXPIRATION to the same unmerged migration along with their fold behaviour.
- The traded-option Money import (phase 5b) waits for a sample file the maintainer records; if it is late, the PR ships without 5b and the codes follow in their own PR.

## Tried and ruled out
- One PR per phase off main (the retirement accounts precedent): Ken asked for a single PR this time.

## Watch out
- Do not open the PR until the phases are built; ask before splitting it.

In the code: docs/future-plans/stock-options.md (assumptions), docs/future-plans/stock-options-tasks.md, branch feat/stock-options.
