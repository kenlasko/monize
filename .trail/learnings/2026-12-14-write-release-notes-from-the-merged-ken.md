---
title: "Write release notes from the merged PRs, but confirm each behaviour in the user guide before stating it"
author: Ken
date: 2026-12-14
branch: docs/release-notes-1.23.0
id: l-616dc5da
scope: repo
status: active
src: agent
---

## Decided
The 1.23.0 notes were drafted from GitHub's generated PR list since the last tag, plus the PR descriptions. Each behaviour was then checked against the user guide before it went into the notes. The All Changes section is the generated list, with its heading renamed.

## Tried and ruled out
Trusting the PR descriptions alone. The KMyMoney sync PR (#2983) says it "deletes not…", and once cut short that reads as if a sync deletes transactions. The user guide says a sync never deletes anything: a transaction deleted in KMyMoney is kept in Monize and listed once.

## Watch out
trail check flags release-notes and README prose as conflicting with learnings about the code whenever they share words ("tax line", "category filter", "Money investment"). Those flags are false positives for a docs-only change. Say so in the commit message rather than rewording the notes.

In the code:
- PR list: `gh api repos/kenlasko/monize/releases/generate-notes -f tag_name=v<new> -f target_commitish=main -f previous_tag_name=v<prev> --jq .body`
- The PRs here are merged with merge commits, so `git log --first-parent v<prev>..HEAD` shows whether anything landed on main outside a PR.
- Behaviour to check against: website/docs/*.md (for example importing-from-kmymoney.md)
