---
title: "Contextual-links task list: batches 6-9 had shipped unticked; the real gap was newer empty lists"
author: Node
date: 2026-12-06
branch: claude/issue-2850
touches:
  - docs/future-plans/in-app-help-contextual-links-tasks.md
  - frontend/src/lib/docs-links.ts
---

## Decided
- Before implementing an unticked future-plans task, `git log --oneline --all | grep` the plan's area: batches 6-9 of the in-app-help contextual-links list had shipped in #2061 (issue #2055) and only the checkboxes were stale.
- What was actually outstanding was drift: empty first-run lists added by later features (shared expenses, payroll deductions, connected apps, warranty claims, rule history, budget buckets, AI review inbox, insights). Found them with a small node scan of every `<EmptyState` block for a `help=` prop; a line grep for `^\s*help=` misses inline and conditional forms.
- No i18n work is needed to add `EmptyState help`: the "How this works" label is `help.howThisWorks`, already in every locale.

## Watch out
- Bonds and loan settlements have no guide section, so their empty states were left without `help` rather than linked to a page top.
- The shared-expenses group overview shows its first-run title ("Your first shared expense starts here") even when the archived filter or search hides every group: pre-existing, reported, not fixed.
