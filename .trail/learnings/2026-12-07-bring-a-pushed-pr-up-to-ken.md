---
title: "Bring a pushed PR up to date by merging main into it, not by rebasing, so the checklist's rebased box can be ticked"
author: Ken
date: 2026-12-07
branch: main
cost: { minutes: 23, tokens: 73197 }
id: l-a9c6341b
scope: repo
status: active
src: agent
touches:
  - AGENTS.md
  - docs/system-invariants.md
  - backend/src/bonds/bond-price.service.spec.ts
  - backend/src/budgets/budget-alert.service.spec.ts
  - ".github/workflows/pr-checklist.yml"
---

## Decided
When a pushed PR branch falls behind main or conflicts, merge origin/main into it and push normally. Rebasing a pushed branch needs a force-push, which AGENTS.md puts under "ask first". After the merge the branch contains main, so the template's "rebased on the latest main" box is honestly true; tick it and say it was done by a merge. CI's "Verify PR checklist" fails a PR body with any unticked box, so leaving it unticked with a note fails CI.
Two PRs that each close half of one invariant both edit that entry in docs/system-invariants.md and conflict when the second merges. Resolve by keeping the Enforcement text of both, setting Status (entry and index row) from what is now closed, and rewriting the "why partial" prose to name only what remains.

## Watch out
`npm run test:changed` on a loaded machine (parallel agents) can fail two specs unrelated to the change: a "well under a second" timing case in the bond price spec, and a budget alert case that depends on the machine's timezone (CI runs TZ=UTC). Rerun them alone with TZ=UTC before treating them as real.

In the code:
- git fetch origin && git merge --no-edit origin/main && git push origin HEAD:<branch>
- backend/src/bonds/bond-price.service.spec.ts ("recomputes a 10-year EDO lot ... in well under a second")
- backend/src/budgets/budget-alert.service.spec.ts ("resolves each budget owner's own current period")
- .github/workflows/pr-checklist.yml counts `- [ ]` lines in the PR body
