---
title: "Retirement accounts ship one phase per pull request off main, with no GitHub tracker issues"
author: Ken
date: 2026-12-15
branch: feat/retirement-accounts-phase1
cost: { minutes: 6, tokens: 109166 }
id: l-9e766d59
scope: repo
status: active
src: agent
touches:
  - docs/future-plans/retirement-accounts-tasks.md
  - docs/specs/retirement-accounts.md
  - docs/future-plans/retirement-accounts.md
---

## Decided
- On 2026-12-14 Ken approved the retirement accounts spec with all nine section 15 choices as written.
- No tracker or sub-issues for this feature: each phase's PR links the plan instead.
- One phase per PR, based on main. The next phase starts only after the previous phase's PR has merged.

## Tried and ruled out
- A tracker plus one sub-issue per phase (the usual flow for multi-PR features): Ken chose to work straight from the plan.
- Stacking phases 1-4 as dependent PRs: retargeting a stack has stranded PRs before, when a merged branch was deleted.

## Watch out
- Each phase is built by subagents on models matched to the task. The main session reviews each diff and commits between tasks.

In the code:
- Plan: docs/future-plans/retirement-accounts.md and retirement-accounts-tasks.md; spec docs/specs/retirement-accounts.md (approval commit cce1e68ee).
- Phase 1 branch: feat/retirement-accounts-phase1, worktree /home/ken/monize-retirement.
