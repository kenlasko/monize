---
title: "Check that a pull request is still open before adding review fixes to its branch"
author: Dan M
date: 2026-12-31
branch: fix/gic-review-findings
id: l-1095dc25
scope: repo
status: active
src: agent
---

## Decided
- A pull request can be merged while its review fixes are still being made. Commits pushed to its branch after that reach nobody, so the fixes go on a new branch from the latest main, with a pull request of their own that names the first one.
- Cherry-pick only the commits made after the merged head and leave out merges of main.

## Watch out
- Run `gh pr view <number> --json state,headRefOid` before starting the fixes and again before a push. `git fetch` alone does not say that a pull request was merged.
- To prove that nothing was lost or added, compare the new branch's tree with `git merge-tree --write-tree <old branch> <latest main>`: the two ids are equal. `git range-diff` then shows each commit as unchanged. Do this before adding anything new to the branch.
- Text written for the first pull request needs another look: "this PR" and the old commit ids are wrong in the new one.
