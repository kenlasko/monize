---
title: Auditing a future-plans task list for unticked items
author: Node
date: 2026-12-06
branch: claude/issue-2847
cost: { minutes: 2, tokens: 48968 }
touches:
  - docs/future-plans/crypto-accounts-tasks.md
  - frontend/package.json
---

## Decided
- The crypto-accounts tasks (docs/future-plans/crypto-accounts-tasks.md) were all done; the three Phase 3 boxes were just never ticked. Audit by finding the commits (`git log -i --grep=crypto`) and re-running the checks the task names, then tick.

## Tried and ruled out
- Treating missing keys in en-GB / en-US as a parity gap: those locales only override some English wording and fall back to en, so they lack most keys by design.
- Treating fr/nl/it values equal to English "Crypto" as untranslated: it is the native word.

## Watch out
- `npm run docs:check` lives in frontend/package.json (no website/package.json) and needs frontend node_modules; a fresh worktree has none, so run `npm ci --ignore-scripts` first.
- trail check flags task-list lines that mention "trail check" or "every" as conflicts; these are lexical false positives, explain them in the commit.
